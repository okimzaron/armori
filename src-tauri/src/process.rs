//! Runs the programs that do the heavy work of a download (yt-dlp, FFmpeg),
//! without a window.

use std::{
    io::{BufRead, BufReader, Read},
    os::windows::{io::AsRawHandle, process::CommandExt},
    process::{Child, Command, Stdio},
    sync::mpsc::{channel, RecvTimeoutError},
    thread,
    time::Duration,
};

use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    },
};

const NO_WINDOW: u32 = 0x0800_0000;
const BELOW_NORMAL_PRIORITY: u32 = 0x0000_4000; // the music must not stutter
const LAST_WORDS: usize = 20; // lines

#[derive(Debug, PartialEq)]
pub enum Failure {
    /// The user stopped it.
    Stopped,
    /// The last lines of what the program had to say about it.
    Error(String),
}

/// Windows closes every program in this group when the group is dropped, and when
/// the app closes. yt-dlp starts more programs, and all of them have to stop.
struct Group(HANDLE);

impl Group {
    fn around(child: &Child) -> Option<Group> {
        // SAFETY: plain Win32 calls. The handle is checked, and closed once, in `drop`.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return None;
            }
            let group = Group(job);
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let size = std::mem::size_of_val(&limits) as u32;
            let set = SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size);
            let added = AssignProcessToJobObject(job, child.as_raw_handle() as HANDLE);
            (set != 0 && added != 0).then_some(group)
        }
    }
}

impl Drop for Group {
    fn drop(&mut self) {
        // SAFETY: `Group` is the only owner of this handle.
        unsafe { CloseHandle(self.0) };
    }
}

/// Runs `command` to its end and gives every line it prints to `on_line`.
/// Asks `stop` ten times a second if it has to stop early.
pub fn run(mut command: Command, stop: &dyn Fn() -> bool, mut on_line: impl FnMut(&str)) -> Result<(), Failure> {
    command.creation_flags(NO_WINDOW | BELOW_NORMAL_PRIORITY);
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|error| Failure::Error(error.to_string()))?;
    let mut group = Group::around(&child);

    let stderr = child.stderr.take().expect("stderr is piped");
    let errors = thread::spawn(move || {
        let mut last: Vec<String> = Vec::new();
        read_lines(stderr, |line| {
            if last.len() == LAST_WORDS {
                last.remove(0);
            }
            last.push(line);
        });
        last.join("\n")
    });
    let stdout = child.stdout.take().expect("stdout is piped");
    let (send, lines) = channel();
    thread::spawn(move || read_lines(stdout, |line| drop(send.send(line))));

    loop {
        if stop() {
            drop(group.take());
            let _ = child.kill();
            let _ = child.wait();
            return Err(Failure::Stopped);
        }
        match lines.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => on_line(&line),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    let status = child.wait().map_err(|error| Failure::Error(error.to_string()))?;
    let last_words = errors.join().unwrap_or_default();
    if status.success() {
        Ok(())
    } else {
        Err(Failure::Error(last_words))
    }
}

fn read_lines(from: impl Read, mut each: impl FnMut(String)) {
    let mut reader = BufReader::new(from);
    let mut line = Vec::new();
    while matches!(reader.read_until(b'\n', &mut line), Ok(count) if count > 0) {
        let text = String::from_utf8_lossy(&line).trim().to_string();
        if !text.is_empty() {
            each(text);
        }
        line.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn cmd(line: &str) -> Command {
        let mut command = Command::new("cmd.exe");
        command.args(["/d", "/c"]).raw_arg(line);
        command
    }

    #[test]
    fn stopping_also_ends_the_programs_it_started() {
        // cmd starts ping, and ping holds the output open for as long as it lives.
        let start = Instant::now();
        let stop = || start.elapsed() > Duration::from_millis(600);
        assert_eq!(run(cmd("ping -n 30 127.0.0.1"), &stop, |_| {}), Err(Failure::Stopped));
        assert!(start.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn lines_and_last_words_come_through() {
        let mut lines = Vec::new();
        assert_eq!(run(cmd("echo one& echo.& echo two"), &|| false, |line| lines.push(line.to_string())), Ok(()));
        assert_eq!(lines, ["one", "two"]);
        let failure = run(cmd("echo it broke 1>&2& exit 3"), &|| false, |_| {});
        assert_eq!(failure, Err(Failure::Error("it broke".into())));
        assert!(matches!(run(Command::new("no-such-program.exe"), &|| false, |_| {}), Err(Failure::Error(_))));
    }
}