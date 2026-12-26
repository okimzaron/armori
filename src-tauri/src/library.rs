//! The local music library: finds songs, reads their tags, remembers the result
//! and hands out the sound data. Nothing in this file is reachable from the
//! YouTube Music page.

use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom},
    path::Path,
    time::UNIX_EPOCH,
};

use lofty::{
    config::ParseOptions,
    file::{AudioFile, TaggedFile, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

/// The most song data one answer carries. The player asks again for the rest,
/// so a huge FLAC file never sits in memory as a whole.
pub const MAX_CHUNK: u64 = 1024 * 1024;

/// Anything bigger than this is not the words of a song.
const MAX_LYRICS: u64 = 256 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalTrack {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    pub folder: String,
    pub modified_ms: u64,
}

/// A playlist can hold both kinds of songs. A YouTube song's id is "yt:" and its video id.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub name: String,
    pub track_ids: Vec<String>,
}

/// What a playlist needs to show and ask for a YouTube song. Never its sound.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct YtmSong {
    pub video_id: String,
    pub title: String,
    pub artist: String,
    pub artwork_url: String,
    pub duration_ms: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LibraryState {
    pub folders: Vec<String>,
    pub playlists: Vec<Playlist>,
    pub ytm_songs: Vec<YtmSong>,
    pub tracks: Vec<LocalTrack>,
}

/// The sound type to tell the browser, or None when this is not a song we play.
pub fn audio_mime(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "mp3" => Some("audio/mpeg"),
        "flac" => Some("audio/flac"),
        "wav" => Some("audio/wav"),
        "m4a" => Some("audio/mp4"),
        "ogg" => Some("audio/ogg"),
        _ => None,
    }
}

/// A short, stable name for a file, so the page never has to handle real paths.
/// (FNV-1a hash; upper and lower case count as the same file, as in Windows.)
pub fn track_id(path: &str) -> String {
    let hash = path.to_lowercase().bytes().fold(0xcbf29ce484222325u64, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
    });
    format!("{hash:016x}")
}

/// Finds every song in the folders. Songs in `known` that did not change are
/// taken from there, which makes a rescan quick.
pub fn scan_folders(folders: &[String], known: &[LocalTrack]) -> Vec<LocalTrack> {
    let known: HashMap<&str, &LocalTrack> = known.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut seen = HashSet::new();
    let mut tracks = Vec::new();
    for entry in folders.iter().flat_map(|folder| WalkDir::new(folder)).flatten() {
        let path = entry.path();
        if !entry.file_type().is_file() || audio_mime(path).is_none() {
            continue;
        }
        let id = track_id(&path.to_string_lossy());
        if !seen.insert(id.clone()) {
            continue;
        }
        let modified_ms = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64);
        tracks.push(match known.get(id.as_str()) {
            Some(track) if track.modified_ms == modified_ms => (*track).clone(),
            _ => read_track(path, id, modified_ms),
        });
    }
    tracks
}

/// Opens a file's tags. A broken file gives None. The tag library works on
/// untrusted bytes, so even a crash inside it is caught here.
fn read_tags(path: &Path, with_cover: bool) -> Option<TaggedFile> {
    std::panic::catch_unwind(|| {
        Probe::open(path)
            .ok()?
            .options(ParseOptions::new().read_cover_art(with_cover))
            .read()
            .ok()
    })
    .ok()
    .flatten()
}

fn read_track(path: &Path, id: String, modified_ms: u64) -> LocalTrack {
    let mut track = LocalTrack {
        id,
        path: path.to_string_lossy().into_owned(),
        title: path.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
        artist: String::new(),
        album: String::new(),
        duration_ms: 0,
        folder: path.parent().unwrap_or(path).to_string_lossy().into_owned(),
        modified_ms,
    };
    let Some(file) = read_tags(path, false) else {
        return track;
    };
    track.duration_ms = file.properties().duration().as_millis() as u64;
    if let Some(tag) = file.primary_tag().or_else(|| file.first_tag()) {
        if let Some(title) = tag.title().filter(|t| !t.trim().is_empty()) {
            track.title = title.into_owned();
        }
        track.artist = tag.artist().unwrap_or_default().into_owned();
        track.album = tag.album().unwrap_or_default().into_owned();
    }
    track
}

/// The cover picture inside a song file: its type and its bytes.
pub fn read_cover(path: &Path) -> Option<(String, Vec<u8>)> {
    let file = read_tags(path, true)?;
    let picture = file.tags().iter().flat_map(|tag| tag.pictures()).next()?;
    let mime = picture.mime_type()?.as_str().to_string();
    mime.starts_with("image/").then(|| (mime, picture.data().to_vec()))
}

/// The words of a song. An .lrc file with the same name goes first, because
/// that one has the time of every line.
pub fn read_lyrics(path: &Path) -> Option<String> {
    let beside = path.with_extension("lrc");
    if fs::metadata(&beside).is_ok_and(|file| file.len() <= MAX_LYRICS) {
        let text = String::from_utf8_lossy(&fs::read(&beside).ok()?).into_owned();
        if !text.trim().is_empty() {
            return Some(text);
        }
    }
    let file = read_tags(path, false)?;
    let text = file
        .tags()
        .iter()
        .flat_map(|tag| [ItemKey::Lyrics, ItemKey::UnsyncLyrics].map(|key| tag.get_string(key)))
        .flatten()
        .find(|text| !text.trim().is_empty() && text.len() as u64 <= MAX_LYRICS)?;
    Some(text.to_string())
}

pub fn load_library(file: &Path) -> LibraryState {
    let Ok(text) = fs::read_to_string(file) else {
        return LibraryState::default();
    };
    serde_json::from_str(&text).unwrap_or_else(|_| {
        // Keep the damaged file next to the new one, so nothing is lost for good.
        let _ = fs::rename(file, file.with_file_name("library.damaged.json"));
        LibraryState::default()
    })
}

pub fn save_library(file: &Path, state: &LibraryState) -> io::Result<()> {
    // Write to the side first: a crash halfway cannot damage the real file.
    let temporary = file.with_extension("tmp");
    fs::write(&temporary, serde_json::to_vec(state)?)?;
    fs::rename(temporary, file)
}

pub struct Chunk {
    pub start: u64,
    pub end: u64, // the last byte that is included
    pub total: u64,
    pub bytes: Vec<u8>,
}

/// Reads "bytes=10-19" style requests. None means: outside the file.
fn parse_range(header: &str, total: u64) -> Option<(u64, u64)> {
    let (first, last) = header.strip_prefix("bytes=")?.split_once('-')?;
    let final_byte = total.checked_sub(1)?;
    let (start, end) = match (first, last) {
        ("", count) => (total.saturating_sub(count.parse().ok()?), final_byte),
        (start, "") => (start.parse().ok()?, final_byte),
        (start, end) => (start.parse().ok()?, end.parse::<u64>().ok()?.min(final_byte)),
    };
    (start <= end).then_some((start, end))
}

/// Reads one piece of a song. Ok(None) means the range is outside the file.
pub fn read_chunk(path: &Path, range: Option<&str>) -> io::Result<Option<Chunk>> {
    let mut file = File::open(path)?;
    let total = file.metadata()?.len();
    let Some((start, end)) = parse_range(range.unwrap_or("bytes=0-"), total) else {
        return Ok(None);
    };
    let end = end.min(start + MAX_CHUNK - 1);
    let mut bytes = vec![0; (end - start + 1) as usize];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut bytes)?;
    Ok(Some(Chunk { start, end, total, bytes }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A real, playable WAV: silence, mono, 8 kHz.
    fn write_wav(path: &Path, seconds: u32) {
        let data_len = 8000 * seconds;
        let mut bytes = Vec::new();
        bytes.extend(b"RIFF");
        bytes.extend((36 + data_len).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16u32.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(8000u32.to_le_bytes());
        bytes.extend(8000u32.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(8u16.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend(data_len.to_le_bytes());
        bytes.extend(vec![128u8; data_len as usize]);
        fs::write(path, bytes).unwrap();
    }

    fn folder_list(dir: &Path) -> Vec<String> {
        vec![dir.to_string_lossy().into_owned()]
    }

    #[test]
    fn scan_filters_supported_extensions() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("album")).unwrap();
        for name in ["a.mp3", "b.FLAC", "c.wav", "album/d.m4a", "album/e.ogg", "notes.txt", "cover.jpg"] {
            fs::write(dir.path().join(name), b"").unwrap();
        }
        let tracks = scan_folders(&folder_list(dir.path()), &[]);
        let mut titles: Vec<_> = tracks.iter().map(|t| t.title.as_str()).collect();
        titles.sort();
        assert_eq!(titles, ["a", "b", "c", "d", "e"]);
    }

    #[test]
    fn scan_skips_unreadable_or_corrupt_audio_without_panicking() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("empty.mp3"), b"").unwrap();
        fs::write(dir.path().join("junk.flac"), b"fLaC\xff\xff\xff\xff not really a song").unwrap();
        write_wav(&dir.path().join("good.wav"), 2);
        let tracks = scan_folders(&folder_list(dir.path()), &[]);
        assert_eq!(tracks.len(), 3);
        let by_title = |title: &str| tracks.iter().find(|t| t.title == title).unwrap();
        assert_eq!(by_title("empty").duration_ms, 0);
        assert_eq!(by_title("junk").duration_ms, 0);
        assert_eq!(by_title("good").duration_ms, 2000);
    }

    #[test]
    fn scan_of_a_missing_folder_is_empty_and_overlapping_folders_do_not_repeat_songs() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("inner")).unwrap();
        fs::write(dir.path().join("inner/song.mp3"), b"").unwrap();
        assert!(scan_folders(&folder_list(&dir.path().join("gone")), &[]).is_empty());
        let both = [folder_list(dir.path()), folder_list(&dir.path().join("inner"))].concat();
        assert_eq!(scan_folders(&both, &[]).len(), 1);
    }

    #[test]
    fn rescan_reuses_known_songs_until_the_file_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("song.wav");
        write_wav(&path, 1);
        let mut known = scan_folders(&folder_list(dir.path()), &[]);
        known[0].title = "From the saved list".into();
        assert_eq!(scan_folders(&folder_list(dir.path()), &known)[0].title, "From the saved list");
        known[0].modified_ms = 1;
        assert_eq!(scan_folders(&folder_list(dir.path()), &known)[0].title, "song");
    }

    #[test]
    fn library_survives_saving_and_a_damaged_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("library.json");
        assert_eq!(load_library(&file), LibraryState::default());
        let state = LibraryState {
            folders: vec!["C:\\Music".into()],
            playlists: vec![Playlist { name: "Gym".into(), track_ids: vec!["1".into(), "yt:dQw4w9WgXcQ".into()] }],
            ytm_songs: vec![YtmSong {
                video_id: "dQw4w9WgXcQ".into(),
                title: "Song".into(),
                artist: "Singer".into(),
                artwork_url: String::new(),
                duration_ms: 213_000,
            }],
            tracks: vec![],
        };
        save_library(&file, &state).unwrap();
        assert_eq!(load_library(&file), state);
        // Version 0.4.0 and older saved no YouTube songs.
        fs::write(&file, r#"{"folders":[],"playlists":[{"name":"Old","trackIds":["1"]}],"tracks":[]}"#).unwrap();
        assert_eq!(load_library(&file).playlists[0].name, "Old");
        fs::write(&file, "{ broken").unwrap();
        assert_eq!(load_library(&file), LibraryState::default());
        assert_eq!(fs::read_to_string(dir.path().join("library.damaged.json")).unwrap(), "{ broken");
    }

    #[test]
    fn lyrics_come_from_the_lrc_file_first_and_then_from_the_song() {
        use lofty::{config::WriteOptions, file::AudioFile, tag::{Tag, TagType}};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("song.wav");
        write_wav(&path, 1);
        assert_eq!(read_lyrics(&path), None);
        let mut song = read_tags(&path, false).unwrap();
        let mut tag = Tag::new(TagType::Id3v2);
        tag.insert_text(ItemKey::UnsyncLyrics, "from the tag".into());
        song.insert_tag(tag);
        song.save_to_path(&path, WriteOptions::default()).unwrap();
        assert_eq!(read_lyrics(&path).unwrap(), "from the tag");
        fs::write(dir.path().join("song.lrc"), "[00:01.00]from the file").unwrap();
        assert_eq!(read_lyrics(&path).unwrap(), "[00:01.00]from the file");
        fs::write(dir.path().join("song.lrc"), vec![b'x'; MAX_LYRICS as usize + 1]).unwrap();
        assert_eq!(read_lyrics(&path).unwrap(), "from the tag");
    }

    #[test]
    fn byte_ranges_are_read_the_way_browsers_send_them() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=90-500", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=20-10", 100), None);
        assert_eq!(parse_range("items=0-5", 100), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
    }

    #[test]
    fn read_chunk_returns_the_right_bytes_and_stays_small() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.wav");
        let bytes: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
        fs::write(&path, &bytes).unwrap();
        let chunk = read_chunk(&path, Some("bytes=1000-1009")).unwrap().unwrap();
        assert_eq!((chunk.start, chunk.end, chunk.total), (1000, 1009, 3_000_000));
        assert_eq!(chunk.bytes, bytes[1000..1010]);
        let first = read_chunk(&path, Some("bytes=0-")).unwrap().unwrap();
        assert_eq!(first.bytes.len() as u64, MAX_CHUNK);
        assert!(read_chunk(&path, Some("bytes=3000000-")).unwrap().is_none());
        assert!(read_chunk(&dir.path().join("gone.mp3"), None).is_err());
    }
}
