//! The YouTube Music page. It is a website we do not control, so everything it
//! says is checked here. It can only report what is playing, and that one of our
//! buttons in its top bar was pressed.

use serde::{Deserialize, Serialize};
use tauri::Url;

pub const HOME: &str = "https://music.youtube.com/";

/// What the page reports. Built by `src/ytm/bridge.ts`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct YtmState {
    pub ready: bool,   // the page (re)loaded and needs the current settings
    pub started: bool, // playback just began, so the other tab must pause
    pub playing: bool,
    pub finished: bool,   // the song our playlist asked for just ended
    pub video_id: String, // empty while an ad plays
    pub title: String,
    pub artist: String,
    pub artwork_url: String,
    pub current_time: f64,
    pub duration: f64,
    pub fx_mode: String, // "direct", "webaudio" or "blocked"
    pub tools: String,   // our buttons in the page: "loading", "shown" or "missing"
    pub press: String,   // the button that was just pressed: "local", "eq", "popOut" or none
}

impl YtmState {
    /// What is known while a page loads. Our buttons only go into YouTube Music.
    pub fn loading(url: &Url) -> Self {
        let tools = if url.host_str() == Some("music.youtube.com") { "loading" } else { "missing" };
        Self { tools: tools.into(), ..Default::default() }.cleaned()
    }

    /// Cuts long text, drops picture links from unknown sites, and replaces
    /// numbers that make no sense.
    pub fn cleaned(mut self) -> Self {
        for text in [&mut self.title, &mut self.artist] {
            *text = text.chars().filter(|c| !c.is_control()).take(300).collect();
        }
        if !is_video_id(&self.video_id) {
            self.video_id.clear();
        }
        if !is_artwork_url(&self.artwork_url) {
            self.artwork_url.clear();
        }
        for number in [&mut self.current_time, &mut self.duration] {
            if !number.is_finite() || *number < 0.0 {
                *number = 0.0;
            }
        }
        if !["direct", "webaudio", "blocked"].contains(&self.fx_mode.as_str()) {
            self.fx_mode = "direct".into();
        }
        if !["loading", "shown"].contains(&self.tools.as_str()) {
            self.tools = "missing".into();
        }
        if !["local", "eq", "popOut"].contains(&self.press.as_str()) {
            self.press.clear();
        }
        self
    }
}

fn is_video_id(text: &str) -> bool {
    text.len() == 11 && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_artwork_url(text: &str) -> bool {
    let Ok(url) = Url::parse(text) else { return false };
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https" && (is_site(host, "googleusercontent.com") || is_site(host, "ytimg.com"))
}

fn is_site(host: &str, site: &str) -> bool {
    host == site || host.strip_suffix(site).is_some_and(|rest| rest.ends_with('.'))
}

/// Pages the YouTube Music tab may open: YouTube itself and Google's sign-in.
/// Sign-in also visits country addresses such as accounts.google.co.uk.
pub fn is_allowed_page(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    let is_country = |ending: &str| {
        let country = ending.strip_prefix("co.").or_else(|| ending.strip_prefix("com.")).unwrap_or(ending);
        country.len() == 2 && country.bytes().all(|b| b.is_ascii_lowercase())
    };
    url.scheme() == "https"
        && (is_site(host, "youtube.com")
            || is_site(host, "google.com")
            || host.strip_prefix("accounts.google.").is_some_and(is_country))
}

/// The line of JavaScript that carries a button press into the page.
/// None when the action is not on the list, or when "song" names something else than a song.
pub fn transport_script(action: &str, value: &serde_json::Value) -> Option<String> {
    let known = ["play", "pause", "toggle", "next", "prev", "seek", "song", "volume", "fx", "tools"];
    let value_fits = action != "song" || value.is_null() || value.as_str().is_some_and(is_video_id);
    (known.contains(&action) && value_fits)
        .then(|| format!("window.__playerBridge?.({}, {});", serde_json::json!(action), value))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(url: &str) -> bool {
        is_allowed_page(&Url::parse(url).unwrap())
    }

    #[test]
    fn only_youtube_and_google_sign_in_pages_may_open() {
        assert!(allowed("https://music.youtube.com/watch?v=1"));
        assert!(allowed("https://accounts.google.com/signin"));
        assert!(allowed("https://accounts.youtube.com/accounts/SetSID"));
        assert!(allowed("https://accounts.google.co.uk/x"));
        assert!(allowed("https://accounts.google.de/x"));
        assert!(!allowed("http://music.youtube.com/"));
        assert!(!allowed("https://evil-youtube.com/"));
        assert!(!allowed("https://youtube.com.evil.io/"));
        assert!(!allowed("https://accounts.google.evil.com/"));
        assert!(!allowed("https://accounts.google.co.evil/"));
        assert!(!allowed("http://localaudio.localhost/abc"));
        assert!(!allowed("http://tauri.localhost/"));
        assert!(!allowed("file:///C:/Users"));
    }

    #[test]
    fn page_reports_are_cleaned() {
        let state = YtmState {
            title: "x".repeat(5000),
            artist: "A\u{0}\nB".into(),
            artwork_url: "https://evil.example/track.gif".into(),
            current_time: f64::NAN,
            duration: -4.0,
            fx_mode: "<script>".into(),
            press: "quit".into(),
            video_id: "a\"b/c?d&e=f".into(),
            ..Default::default()
        }
        .cleaned();
        assert_eq!(state.title.len(), 300);
        assert_eq!(state.artist, "AB");
        assert_eq!((state.artwork_url.as_str(), state.video_id.as_str()), ("", ""));
        assert_eq!((state.current_time, state.duration), (0.0, 0.0));
        assert_eq!(state.fx_mode, "direct");
        assert_eq!((state.tools.as_str(), state.press.as_str()), ("missing", ""));
        let cover = "https://lh3.googleusercontent.com/cover=w544";
        assert_eq!(YtmState { artwork_url: cover.into(), ..Default::default() }.cleaned().artwork_url, cover);
    }

    #[test]
    fn transport_only_passes_known_actions_and_quotes_the_value() {
        assert_eq!(transport_script("seek", &serde_json::json!(12.5)).unwrap(), r#"window.__playerBridge?.("seek", 12.5);"#);
        let tricky = transport_script("fx", &serde_json::json!("\");alert(1)//")).unwrap();
        assert_eq!(tricky, r#"window.__playerBridge?.("fx", "\");alert(1)//");"#);
        assert!(transport_script("eval", &serde_json::Value::Null).is_none());
        assert!(transport_script("song", &serde_json::json!("dQw4w9WgXcQ")).is_some());
        assert!(transport_script("song", &serde_json::Value::Null).is_some());
        for wrong in ["dQw4w9WgXc", "dQw4w9WgXcQ&list=1", "/a/b/c/d/ef", "https://x.y"] {
            assert!(transport_script("song", &serde_json::json!(wrong)).is_none(), "{wrong}");
        }
    }
}
