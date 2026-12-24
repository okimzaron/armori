//! Windows media controls: the keyboard's media keys, and the small player that
//! Windows shows with the volume and on the lock screen.

use std::{path::PathBuf, time::Duration};

use serde::{Deserialize, Serialize};
use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig};
use tauri::{AppHandle, Emitter, Manager, Window};

/// The song in the bottom bar, whichever tab it comes from.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NowPlaying {
    pub playing: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub artwork_url: String, // YouTube Music: a web link
    pub track_id: String,    // Local Music: the song whose cover to show
    pub position: f64,
    pub duration: f64,
}

/// A media key, sent to the main page, which knows which tab is active.
#[derive(Serialize, Clone)]
struct MediaKey {
    action: &'static str,
    value: Option<f64>,
}

pub fn press(app: &AppHandle, action: &'static str, value: Option<f64>) {
    let _ = app.emit_to(crate::SHELL, "media-key", MediaKey { action, value });
}

pub struct MediaKeys {
    controls: MediaControls,
    shown: Option<(String, String, String, String, u64)>,
}

impl MediaKeys {
    pub fn new(window: &Window) -> Option<Self> {
        let mut controls = MediaControls::new(PlatformConfig {
            display_name: "YT Music Player",
            dbus_name: "yt_music_player",
            hwnd: Some(window.hwnd().ok()?.0),
        })
        .ok()?;
        let app = window.app_handle().clone();
        controls
            .attach(move |event| match event {
                MediaControlEvent::Play => press(&app, "play", None),
                MediaControlEvent::Pause | MediaControlEvent::Stop => press(&app, "pause", None),
                MediaControlEvent::Toggle => press(&app, "toggle", None),
                MediaControlEvent::Next => press(&app, "next", None),
                MediaControlEvent::Previous => press(&app, "prev", None),
                MediaControlEvent::SetPosition(position) => press(&app, "seek", Some(position.0.as_secs_f64())),
                _ => {}
            })
            .ok()?;
        Some(Self { controls, shown: None })
    }

    /// `cover` is the picture file for a local song. Failures are ignored: the
    /// music must go on even if Windows does not want to show it.
    pub fn update(&mut self, now: &NowPlaying, cover: impl FnOnce() -> Option<PathBuf>) {
        let seconds = |value: f64| Duration::try_from_secs_f64(value).unwrap_or_default();
        let song = (
            now.title.clone(),
            now.artist.clone(),
            now.track_id.clone(),
            now.artwork_url.clone(),
            now.duration as u64,
        );
        if self.shown.as_ref() != Some(&song) {
            let cover_url = if now.track_id.is_empty() {
                (!now.artwork_url.is_empty()).then(|| now.artwork_url.clone())
            } else {
                cover().map(|path| format!("file://{}", path.display()))
            };
            let _ = self.controls.set_metadata(MediaMetadata {
                title: Some(&now.title),
                artist: Some(&now.artist),
                album: Some(&now.album),
                cover_url: cover_url.as_deref(),
                duration: Some(seconds(now.duration)),
            });
            self.shown = Some(song);
        }
        let progress = Some(MediaPosition(seconds(now.position)));
        let _ = self.controls.set_playback(if now.playing {
            MediaPlayback::Playing { progress }
        } else {
            MediaPlayback::Paused { progress }
        });
    }
}
