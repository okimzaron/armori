//! Saves the sound behind a link as an MP3, with yt-dlp. No sign-ins and no cookies:
//! it only gets what everybody can open.

use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Url};

use crate::{
    library,
    process::{run, Failure},
    tools,
};

const STOPPED: &str = "Stopped";

pub struct Downloads {
    /// Where the MP3s go.
    folder: PathBuf,
    /// Half finished files, never seen by the library.
    work: PathBuf,
    /// Places that may have yt-dlp, FFmpeg and Node. New ones go into the first.
    tools: Vec<PathBuf>,
    one_at_a_time: Mutex<()>,
    stopped: AtomicU32, // the number of the download that has to stop
}

impl Downloads {
    pub fn new(app: &AppHandle, data_dir: &Path, is_test: bool) -> Self {
        let mut tools = vec![data_dir.join("tools")];
        let mut folder = data_dir.join("Music");
        if !is_test {
            if let Ok(music) = app.path().audio_dir() {
                folder = music.join("Armori");
            }
            if let Ok(apps) = app.path().local_data_dir() {
                tools.push(apps.join("local.armorihub.desktop").join("tools"));
            }
        }
        Self { folder, work: data_dir.join("download"), tools, one_at_a_time: Mutex::default(), stopped: AtomicU32::new(0) }
    }
}

/// How far a download is, as the page shows it.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Step {
    id: u32,
    text: String,
    title: String,
    percent: Option<f64>,
}

/// A finished song: its id in the library, once `folder` is scanned.
#[derive(Serialize)]
pub struct Saved {
    id: String,
    folder: PathBuf,
}

#[tauri::command]
pub async fn download_song(app: AppHandle, id: u32, link: String) -> Result<Saved, String> {
    let work = move || {
        let downloads = app.state::<Downloads>();
        let stop = || downloads.stopped.load(Ordering::SeqCst) == id;
        let tell = |step: Step| drop(app.emit_to(crate::SHELL, "download-step", Step { id, ..step }));
        let file = download(&downloads, &link, &stop, &tell).map_err(|error| if stop() { STOPPED.into() } else { error })?;
        Ok(Saved { id: library::track_id(&file.to_string_lossy()), folder: downloads.folder.clone() })
    };
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn stop_download(downloads: State<Downloads>, id: u32) {
    downloads.stopped.store(id, Ordering::SeqCst);
}

#[tauri::command]
pub async fn open_download_folder(downloads: State<'_, Downloads>) -> Result<(), String> {
    fs::create_dir_all(&downloads.folder).map_err(|error| error.to_string())?;
    Command::new("explorer.exe").arg(&downloads.folder).spawn().map(drop).map_err(|error| error.to_string())
}

/// Checks a pasted link before anything goes online.
fn check_link(link: &str) -> Result<Url, String> {
    let url = Url::parse(link).ok().filter(|url| matches!(url.scheme(), "http" | "https"));
    let url = url.ok_or("That is not a link. It should start with https://")?;
    let site = url.host_str().unwrap_or_default().trim_end_matches('.');
    if !site.contains('.') {
        return Err("That is not a link to a website.".into());
    }
    if site.ends_with("youtube.com") && url.path().starts_with("/playlist") {
        return Err("That is a whole playlist. Paste the link of one song.".into());
    }
    // Its other pages are albums, artists and lists.
    if site == "music.youtube.com" && !url.query_pairs().any(|(name, id)| name == "v" && !id.is_empty()) {
        return Err("That is not one song. In YouTube Music, press the three dots of a song, then Share, and copy that link.".into());
    }
    Ok(url)
}

fn download(downloads: &Downloads, link: &str, stop: &dyn Fn() -> bool, tell: &dyn Fn(Step)) -> Result<PathBuf, String> {
    let link = check_link(link)?;
    let _turn = downloads.one_at_a_time.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let say = |text: &str| tell(Step { text: text.into(), ..Step::default() });

    say("Starting");
    let tools = tools::ready_folder(&downloads.tools, stop, &mut |percent, size| {
        let text = format!("Getting the tools for this ({size} MB, only once)");
        tell(Step { text, percent: Some(percent), ..Step::default() });
    })?;
    let mut problem = String::new();
    for second_try in [false, true] {
        if second_try {
            // Sites change a lot, and a newer yt-dlp often knows about it already.
            say("Trying again with the newest downloader");
            let mut update = Command::new(tools.join("yt-dlp.exe"));
            update.args(["--ignore-config", "-U"]);
            let _ = run(update, stop, |_| {});
        }
        let _ = fs::remove_dir_all(&downloads.work); // also what an earlier stop left behind
        let work = downloads.work.join(if second_try { "2" } else { "1" });
        fs::create_dir_all(&work).map_err(|error| format!("Could not start the download. ({error})"))?;
        let result = run(yt_dlp(&tools, &link, second_try, &work), stop, |line| {
            if let Some(step) = read_step(line) {
                tell(step);
            } else if line.starts_with("[ExtractAudio]") {
                say("Making the MP3");
            }
        });
        let result = match result {
            Ok(()) => finished_file(&work)
                .ok_or("There is no sound to save there. A live stream only works after it ends.".to_string())
                .and_then(|file| deliver(&file, &downloads.folder)),
            Err(Failure::Stopped) => Err(STOPPED.into()),
            Err(Failure::Error(words)) => match explain(&words) {
                Some(text) => Err(text.into()),
                None => {
                    problem = words.lines().rfind(|line| line.starts_with("ERROR")).unwrap_or(&words).chars().take(200).collect();
                    continue;
                }
            },
        };
        let _ = fs::remove_dir_all(&downloads.work);
        return result;
    }
    let _ = fs::remove_dir_all(&downloads.work);
    Err(format!("That did not work. ({problem})"))
}

const MARK: &str = "ARMORI|";

fn yt_dlp(tools: &Path, link: &Url, second_try: bool, work: &Path) -> Command {
    let mut command = Command::new(tools.join("yt-dlp.exe"));
    command.current_dir(work);
    command.args(["--ignore-config", "--no-playlist", "--playlist-items", "1", "--no-remote-components", "--windows-filenames"]);
    command.args(["--encoding", "utf-8", "--no-colors", "--newline", "--progress-delta", "0.3"]);
    command.args(["--progress-template", &format!("download:{MARK}%(progress._percent_str)s|%(info.title)s")]);
    command.args(["--socket-timeout", "20", "--retries", "3", "--fragment-retries", "3", "--concurrent-fragments", "4"]);
    command.args(["--abort-on-unavailable-fragments", "--match-filter", "!is_live", "-o", "%(title).100s.%(ext)s"]);
    if second_try {
        // One ready-made file, and only formats that really open.
        command.args(["--check-formats", "-f", "b/ba"]);
    } else {
        command.args(["-f", "ba/b"]);
    }
    command.args(["-x", "--audio-format", "mp3", "--audio-quality", "320K"]);
    command.args(["--embed-metadata", "--embed-thumbnail", "--convert-thumbnails", "jpg"]);
    command.arg("--ffmpeg-location").arg(tools);
    // YouTube needs a program that can run JavaScript.
    command.arg("--js-runtimes").arg(format!("node:{}", tools.join("node.exe").display()));
    command.args(["--", link.as_str()]);
    command
}

fn read_step(line: &str) -> Option<Step> {
    let (percent, title) = line.strip_prefix(MARK)?.split_once('|')?;
    let percent = percent.trim().trim_end_matches('%').parse().ok();
    Some(Step { text: "Downloading".into(), title: title.into(), percent, ..Step::default() })
}

fn finished_file(work: &Path) -> Option<PathBuf> {
    let mut files = fs::read_dir(work).ok()?.flatten().map(|entry| entry.path());
    files.find(|path| path.is_file() && path.extension().is_some_and(|ending| ending == "mp3"))
}

/// Moves a finished song to its folder. Takes "name (2).mp3" when "name.mp3" exists.
fn deliver(made: &Path, folder: &Path) -> Result<PathBuf, String> {
    let name = made.file_stem().unwrap_or_default().to_string_lossy().trim().to_string();
    let target = (1..)
        .map(|n| folder.join(if n == 1 { format!("{name}.mp3") } else { format!("{name} ({n}).mp3") }))
        .find(|path| !path.exists())
        .expect("numbers do not run out");
    fs::create_dir_all(folder)
        .and_then(|()| fs::rename(made, &target).or_else(|_| copy(made, &target))) // another drive needs a copy
        .map_err(|error| format!("Could not save it in {}. ({error})", folder.display()))?;
    Ok(target)
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    fs::copy(from, to).map(drop).inspect_err(|_| drop(fs::remove_file(to)))
}

/// Plain words for yt-dlp's error, when a second try has no use.
fn explain(words: &str) -> Option<&'static str> {
    let words = words.to_lowercase();
    let known: &[(&[&str], &str)] = &[
        (&["private video", "video is private", "is private"], "This one is private."),
        (&["drm"], "This one is copy-protected, so it can't be saved."),
        (&["http error 429", "too many requests", "not a bot"], "The site is blocking downloads right now. Wait a while and try again."),
        (&["confirm your age", "age-restricted", "sign in", "log in", "login required", "logged-in", "--cookies"], "You have to sign in to play this, so it can't be saved here."),
        (&["not available in your country", "in your country"], "This one is not available in your country."),
        (&["copyright", "removed by", "has been removed", "video unavailable", "video is unavailable", "http error 404", "does not exist"], "This one is gone, or it never was public."),
        (&["no video could be found", "no video in this", "there's no video", "there is no video"], "There is nothing to play in that post."),
        (&["unsupported url"], "This site is not supported."),
        (&["getaddrinfo", "failed to resolve", "name resolution"], "Can't reach that site. Check the link and your internet."),
        (&["no space left", "disk full"], "The disk is full."),
    ];
    known.iter().find(|(signs, _)| signs.iter().any(|sign| words.contains(sign))).map(|(_, text)| *text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_are_checked_before_anything_goes_online() {
        for good in ["https://youtu.be/abc", "http://x.com/a/status/1", "HTTPS://soundcloud.com/a/b", "https://www.youtube.com/watch?v=a&list=PL1"] {
            assert!(check_link(good).is_ok(), "{good}");
        }
        for bad in ["", "hello", "file:///C:/secret.txt", "--exec calc", "https://nodots", "https://a.com --exec calc"] {
            assert!(check_link(bad).is_err(), "{bad}");
        }
        assert!(check_link("https://www.youtube.com/playlist?list=PL1").unwrap_err().contains("playlist"));
    }

    #[test]
    fn youtube_music_links_are_for_one_song() {
        for song in ["https://music.youtube.com/watch?v=a&si=b", "https://music.youtube.com/watch?v=a&list=RDAMVMa"] {
            assert!(check_link(song).is_ok(), "{song}");
        }
        for other in ["https://music.youtube.com/", "https://music.youtube.com/browse/MPREb_1", "https://music.youtube.com/watch?v="] {
            assert!(check_link(other).unwrap_err().contains("not one song"), "{other}");
        }
        assert!(check_link("https://music.youtube.com/playlist?list=a").unwrap_err().contains("playlist"));
    }

    #[test]
    fn progress_and_errors_in_plain_words() {
        let step = read_step("ARMORI|  45.3%|Me | You: live").unwrap();
        assert_eq!((step.percent, step.title.as_str()), (Some(45.3), "Me | You: live"));
        assert_eq!(read_step("ARMORI|N/A|A").unwrap().percent, None);
        assert!(read_step("[ExtractAudio] Destination: a.mp3").is_none());
        assert_eq!(explain("ERROR: [youtube] x: Private video. Sign in if you've been granted access"), Some("This one is private."));
        assert_eq!(explain("ERROR: unable to extract player version"), None);
    }

    #[test]
    fn a_new_song_never_replaces_an_older_one() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("Music");
        for expected in ["song.mp3", "song (2).mp3", "song (3).mp3"] {
            let made = dir.path().join("song.mp3");
            fs::write(&made, expected).unwrap();
            assert_eq!(deliver(&made, &folder), Ok(folder.join(expected)));
            assert_eq!(fs::read_to_string(folder.join(expected)).unwrap(), expected);
        }
    }
}