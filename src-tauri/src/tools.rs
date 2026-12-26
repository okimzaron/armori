//! Gets yt-dlp, FFmpeg and Node from their official pages, the first time a song
//! is downloaded. They are far bigger than the app, so the installer does not carry
//! them. Armori Hub uses the same ones, so if it is installed there is nothing to get.

use std::{
    fs::{self, File},
    io::{self, ErrorKind, Read, Write},
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

use sha2::{Digest, Sha256};

/// One download. Its size and hash are fixed here, so a changed file is never used.
struct Package {
    /// Also the name of the file that marks it as finished. A new version needs a new name.
    name: &'static str,
    url: String,
    size: u64,
    sha256: String,
    /// The folder inside the zip that holds `files`. None: the download is the file itself.
    zip_folder: Option<&'static str>,
    files: &'static [&'static str],
}

/// Keep these the same as in Armori Hub (setup.rs), or the two apps cannot share them.
fn packages() -> Vec<Package> {
    vec![
        Package {
            name: "ffmpeg-9.1",
            url: "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build-shared.zip".into(),
            size: 104_990_867,
            sha256: "d010a19b78d5eae62dca8d4c7f195acd56dae8ed6fb85f72821edd9437da2898".into(),
            zip_folder: Some("ffmpeg-9.1-full_build-shared/bin/"),
            files: &[
                "ffmpeg.exe",
                "ffprobe.exe",
                "avcodec-63.dll",
                "avdevice-63.dll",
                "avfilter-12.dll",
                "avformat-63.dll",
                "avutil-61.dll",
                "swresample-7.dll",
                "swscale-10.dll",
            ],
        },
        Package {
            name: "node-24.20.0",
            url: "https://nodejs.org/dist/v24.20.0/node-v24.20.0-win-x64.zip".into(),
            size: 37_539_751,
            sha256: "6cac9ffbca8f6a47091e4b5c772e0606049c3871cb67d900c0cedde630e545ba".into(),
            zip_folder: Some("node-v24.20.0-win-x64/"),
            files: &["node.exe"],
        },
        // No version in the name: yt-dlp updates itself later, and that must not be undone.
        Package {
            name: "yt-dlp",
            url: "https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe".into(),
            size: 23_676_803,
            sha256: "4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6".into(),
            zip_folder: None,
            files: &["yt-dlp.exe"],
        },
    ]
}

/// A connection that gives nothing for this long is seen as broken.
const PATIENCE: Duration = Duration::from_secs(30);

/// Answers the first of these folders that has all the programs. If none has, it
/// gets them into the first one. `on_step` hears the percentage and the size in MB.
pub fn ready_folder(folders: &[PathBuf], stop: &dyn Fn() -> bool, on_step: &mut dyn FnMut(f64, u64)) -> Result<PathBuf, String> {
    ready_folder_with(&packages(), folders, stop, on_step)
}

fn ready_folder_with(
    packages: &[Package],
    folders: &[PathBuf],
    stop: &dyn Fn() -> bool,
    on_step: &mut dyn FnMut(f64, u64),
) -> Result<PathBuf, String> {
    if let Some(folder) = folders.iter().find(|folder| packages.iter().all(|package| package.is_ready(folder))) {
        return Ok(folder.clone());
    }
    let folder = &folders[0];
    let missing: Vec<_> = packages.iter().filter(|package| !package.is_ready(folder)).collect();
    let total: u64 = missing.iter().map(|package| package.size).sum();
    let mut finished = 0;
    for package in missing {
        let mut on_bytes = |bytes: u64| on_step((finished + bytes) as f64 * 100.0 / total as f64, total / 1_000_000);
        let mut result = package.get(folder, stop, &mut on_bytes);
        if result.is_err() && !stop() {
            thread::sleep(Duration::from_secs(2)); // A lost connection is often back a moment later.
            result = package.get(folder, stop, &mut on_bytes);
        }
        result?;
        finished += package.size;
    }
    Ok(folder.clone())
}

impl Package {
    fn marker(&self, folder: &Path) -> PathBuf {
        folder.join(format!("{}.ok", self.name))
    }

    fn is_ready(&self, folder: &Path) -> bool {
        self.marker(folder).exists() && self.files.iter().all(|file| folder.join(file).exists())
    }

    /// Downloads into a side folder, checks, unpacks, and only then moves the files in place.
    fn get(&self, folder: &Path, stop: &dyn Fn() -> bool, on_bytes: &mut dyn FnMut(u64)) -> Result<(), String> {
        let side = folder.join(".new");
        let _ = fs::remove_dir_all(&side);
        fs::create_dir_all(&side).map_err(disk_problem)?;
        let result = self.download(&side.join("download"), stop, on_bytes).and_then(|()| {
            self.unpack(&side).map_err(disk_problem)?;
            self.move_in(&side, folder).map_err(disk_problem)
        });
        let _ = fs::remove_dir_all(&side);
        result
    }

    fn download(&self, to: &Path, stop: &dyn Fn() -> bool, on_bytes: &mut dyn FnMut(u64)) -> Result<(), String> {
        let offline = |_| "Could not get the tools. Check your internet and try again.".to_string();
        // For reading, this timeout counts from the last bytes, not from the start.
        let client = reqwest::blocking::Client::builder().timeout(PATIENCE).build().map_err(offline)?;
        let reply = client.get(&self.url).send().and_then(|reply| reply.error_for_status());
        let mut reply = reply.map_err(offline)?;
        let mut file = File::create(to).map_err(disk_problem)?;
        let mut hash = Sha256::new();
        let mut done = 0;
        let mut buffer = vec![0; 256 * 1024];
        while done <= self.size {
            if stop() {
                return Err("Stopped".into());
            }
            let count = reply.read(&mut buffer).map_err(|_| "The connection was lost. Try again.".to_string())?;
            if count == 0 {
                break;
            }
            file.write_all(&buffer[..count]).map_err(disk_problem)?;
            hash.update(&buffer[..count]);
            done += count as u64;
            on_bytes(done.min(self.size));
        }
        let sha256: String = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
        if sha256 == self.sha256 {
            Ok(())
        } else {
            Err("The tools came in broken, so they were thrown away. Try again.".into())
        }
    }

    fn unpack(&self, side: &Path) -> io::Result<()> {
        let download = side.join("download");
        let Some(inside) = self.zip_folder else {
            return fs::rename(download, side.join(self.files[0]));
        };
        let mut zip = zip::ZipArchive::new(File::open(&download)?)?;
        for name in self.files {
            let mut packed = zip.by_name(&format!("{inside}{name}"))?;
            io::copy(&mut packed, &mut File::create(side.join(name))?)?;
        }
        Ok(())
    }

    fn move_in(&self, side: &Path, folder: &Path) -> io::Result<()> {
        for name in self.files {
            fs::rename(side.join(name), folder.join(name))?;
        }
        fs::write(self.marker(folder), "")
    }
}

fn disk_problem(error: io::Error) -> String {
    match error.kind() {
        ErrorKind::StorageFull => "Your disk is full. The tools need about 500 MB.".into(),
        _ => format!("Could not save the tools. Your antivirus may be in the way. ({error})"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A tiny web server that gives these answers in order, then stops.
    fn serve(answers: Vec<Vec<u8>>) -> String {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/file", server.local_addr().unwrap());
        thread::spawn(move || {
            for answer in answers {
                let (mut line, _) = server.accept().unwrap();
                let _ = line.read(&mut [0; 2048]);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", answer.len());
                let _ = line.write_all(head.as_bytes()).and_then(|()| line.write_all(&answer));
            }
        });
        address
    }

    fn make_zip() -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        for (name, text) in [("tool/bin/a.exe", "one"), ("tool/bin/b.dll", "two"), ("tool/readme.txt", "no")] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn package(url: String, data: &[u8]) -> Package {
        let sha256 = Sha256::digest(data).iter().map(|byte| format!("{byte:02x}")).collect();
        Package { name: "tool-1", url, size: data.len() as u64, sha256, zip_folder: Some("tool/bin/"), files: &["a.exe", "b.dll"] }
    }

    #[test]
    fn tools_are_checked_unpacked_and_only_downloaded_once() {
        let dir = tempfile::tempdir().unwrap();
        let folders = [dir.path().join("ours"), dir.path().join("hub")];
        let data = make_zip();
        // The first answer is wrong, so it is thrown away and asked for again.
        let url = serve(vec![b"something else".to_vec(), data.clone()]);
        let mut last = 0.0;
        let found = ready_folder_with(&[package(url, &data)], &folders, &|| false, &mut |percent, _| last = percent);
        assert_eq!((found.as_ref(), last), (Ok(&folders[0]), 100.0));
        let mut names: Vec<_> = fs::read_dir(&folders[0]).unwrap().map(|entry| entry.unwrap().file_name()).collect();
        names.sort();
        assert_eq!(names, ["a.exe", "b.dll", "tool-1.ok"]);

        let gone = [package("http://127.0.0.1:9/".into(), &data)];
        let again = |folders: &[PathBuf]| ready_folder_with(&gone, folders, &|| false, &mut |_, _| panic!("nothing to get"));
        assert_eq!(again(&folders), Ok(folders[0].clone()));
        fs::rename(&folders[0], &folders[1]).unwrap();
        assert_eq!(again(&folders), Ok(folders[1].clone()), "the ones of Armori Hub are good too");
    }

    #[test]
    fn a_wrong_file_is_never_used_and_stop_works() {
        let dir = tempfile::tempdir().unwrap();
        let folders = [dir.path().to_path_buf()];
        let data = make_zip();
        let url = serve(vec![b"bad".to_vec(), vec![7; data.len() * 3]]);
        let error = ready_folder_with(&[package(url, &data)], &folders, &|| false, &mut |_, _| {}).unwrap_err();
        assert!(error.contains("broken"), "{error}");
        let url = serve(vec![data.clone()]);
        assert!(ready_folder_with(&[package(url, &data)], &folders, &|| true, &mut |_, _| {}).is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}