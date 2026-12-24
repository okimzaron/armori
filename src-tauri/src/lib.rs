//! One window with two web pages in it:
//!   "shell"  our own page: tabs, local music, effects and the bottom bar
//!   "ytm"    music.youtube.com, placed on top of the shell's middle area
//! `capabilities/` lists what each page may call. The ytm page gets one command.

mod library;
mod media_keys;
mod ytm;

use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use library::{LibraryState, LocalTrack, Playlist};
use media_keys::{MediaKeys, NowPlaying};
use serde::{Deserialize, Serialize};
use tauri::{
    image::Image,
    include_image,
    http,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{Color, NewWindowResponse, WebviewBuilder},
    window::WindowBuilder,
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    Window, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;

pub(crate) const SHELL: &str = "shell";
const YTM: &str = "ytm";
const FULL_SIZE: LogicalSize<f64> = LogicalSize::new(1040.0, 700.0);
const FULL_MIN_SIZE: LogicalSize<f64> = LogicalSize::new(760.0, 480.0);
const COMPACT_SIZE: LogicalSize<f64> = LogicalSize::new(380.0, 140.0); // also the smallest it can be
const FULL_WINDOW_FILE: &str = "window.json";
const COMPACT_WINDOW_FILE: &str = "small_window.json";
const BACKGROUND: Color = Color(15, 15, 18, 255);

// Both pages share one browser engine, which saves memory. That only works when
// they start with the same options.
// - HardwareMediaKeyHandling is off because `media_keys.rs` does that job.
// - The autoplay rule lets the bottom bar start a song without a click in the page.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,HardwareMediaKeyHandling \
                            --autoplay-policy=no-user-gesture-required";

struct App {
    data_dir: PathBuf,
    library: Mutex<LibraryState>,
    media_keys: Mutex<Option<MediaKeys>>,
    full_window: Mutex<Option<SavedWindow>>, // set while the small player is on
}

impl App {
    fn library_file(&self) -> PathBuf {
        self.data_dir.join("library.json")
    }

    /// Only songs the user added can be played or read, never any other file.
    fn track_path(&self, id: &str) -> Option<PathBuf> {
        let library = self.library.lock().unwrap();
        library.tracks.iter().find(|t| t.id == id).map(|t| t.path.clone().into())
    }
}

// ---------------------------------------------------------------- local music

#[tauri::command]
async fn pick_music_folders(app: AppHandle) -> Vec<String> {
    let picked = app.dialog().file().set_title("Choose music folders").blocking_pick_folders();
    picked
        .unwrap_or_default()
        .into_iter()
        .filter_map(|folder| folder.into_path().ok())
        .map(|folder| folder.to_string_lossy().into_owned())
        .collect()
}

#[tauri::command]
fn load_library_state(app: State<App>) -> LibraryState {
    app.library.lock().unwrap().clone()
}

#[tauri::command]
async fn save_playlists(app: State<'_, App>, playlists: Vec<Playlist>) -> Result<(), String> {
    let mut library = app.library.lock().unwrap();
    library.playlists = playlists;
    library::save_library(&app.library_file(), &library).map_err(|e| e.to_string())
}

#[tauri::command]
async fn scan_music_folders(app: State<'_, App>, folders: Vec<String>) -> Result<Vec<LocalTrack>, String> {
    // The lock is not held during the scan, so music keeps playing.
    let known = app.library.lock().unwrap().tracks.clone();
    let tracks = library::scan_folders(&folders, &known);
    let mut library = app.library.lock().unwrap();
    library.folders = folders;
    library.tracks = tracks.clone();
    library::save_library(&app.library_file(), &library).map_err(|e| e.to_string())?;
    Ok(tracks)
}

/// The cover as a data link, or None when the song has no picture.
#[tauri::command]
async fn get_track_artwork(app: State<'_, App>, id: String) -> Result<Option<String>, String> {
    let cover = app.track_path(&id).and_then(|path| library::read_cover(&path));
    Ok(cover.map(|(mime, bytes)| format!("data:{mime};base64,{}", STANDARD.encode(bytes))))
}

/// Answers `http://localaudio.localhost/<song id>` with a piece of that song.
fn serve_audio(app: &App, from_shell: bool, request: &http::Request<Vec<u8>>) -> http::Response<Vec<u8>> {
    let shell_origin = if tauri::is_dev() { "http://localhost:1420" } else { "http://tauri.localhost" };
    let answer = http::Response::builder().header("Access-Control-Allow-Origin", shell_origin);
    let refuse = |status: u16| http::Response::builder().status(status).body(Vec::new()).unwrap();
    if !from_shell {
        return refuse(403);
    }
    let Some(path) = app.track_path(request.uri().path().trim_matches('/')) else {
        return refuse(404);
    };
    let range = request.headers().get("range").and_then(|r| r.to_str().ok());
    match library::read_chunk(&path, range) {
        Ok(Some(chunk)) => answer
            .status(206)
            .header("Content-Type", library::audio_mime(&path).unwrap_or("application/octet-stream"))
            .header("Accept-Ranges", "bytes")
            .header("Content-Range", format!("bytes {}-{}/{}", chunk.start, chunk.end, chunk.total))
            .header("Content-Length", chunk.bytes.len())
            .body(chunk.bytes)
            .unwrap(),
        Ok(None) => refuse(416),
        Err(_) => refuse(404),
    }
}

// -------------------------------------------------------------- YouTube Music

/// The only command the YouTube Music page can call.
#[tauri::command]
fn ytm_state(app: AppHandle, state: ytm::YtmState) {
    let _ = app.emit_to(SHELL, "ytm-state", state.cleaned());
}

#[tauri::command]
fn ytm_transport(app: AppHandle, action: String, value: serde_json::Value) -> Result<(), String> {
    let page = app.get_webview(YTM).ok_or("The YouTube Music page is not open")?;
    if action == "reload" {
        return page.navigate(ytm::HOME.parse().unwrap()).map_err(|e| e.to_string());
    }
    let script = ytm::transport_script(&action, &value).ok_or("Unknown action")?;
    page.eval(script).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Puts the YouTube Music page over this part of the window, or hides it.
/// A hidden page keeps playing.
#[tauri::command]
fn set_ytm_area(app: AppHandle, area: Option<Area>) -> tauri::Result<()> {
    let Some(page) = app.get_webview(YTM) else { return Ok(()) };
    match area {
        Some(area) => {
            page.set_position(LogicalPosition::new(area.x, area.y))?;
            page.set_size(LogicalSize::new(area.width, area.height))?;
            page.show()
        }
        None => page.hide(),
    }
}

// ------------------------------------------------------ window, tray and keys

#[derive(Serialize, Deserialize, Clone, Copy)]
struct SavedWindow {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

impl SavedWindow {
    fn of(window: &Window) -> tauri::Result<Self> {
        let (position, size) = (window.outer_position()?, window.inner_size()?);
        Ok(Self { x: position.x, y: position.y, width: size.width, height: size.height, maximized: window.is_maximized()? })
    }

    fn load(file: &Path) -> Option<Self> {
        serde_json::from_slice(&fs::read(file).ok()?).ok()
    }

    fn save(&self, file: &Path) {
        let _ = fs::write(file, serde_json::to_vec(self).unwrap_or_default());
    }

    fn restore(&self, window: &Window) -> tauri::Result<()> {
        // Skip the position when that screen is no longer connected.
        let visible = window.available_monitors()?.iter().any(|monitor| {
            let (left, top) = (monitor.position().x, monitor.position().y);
            let (right, bottom) = (left + monitor.size().width as i32, top + monitor.size().height as i32);
            self.x + 100 < right && self.x + 100 > left && self.y >= top && self.y + 50 < bottom
        });
        window.set_size(PhysicalSize::new(self.width, self.height))?;
        if visible {
            window.set_position(PhysicalPosition::new(self.x, self.y))?;
        }
        if self.maximized {
            window.maximize()?;
        }
        Ok(())
    }
}

/// Switches between the full window and the small player. Each one comes back
/// with the size and place the user gave it.
#[tauri::command]
fn set_compact(window: Window, app: State<App>, compact: bool, on_top: bool) -> tauri::Result<()> {
    let mut full_window = app.full_window.lock().unwrap();
    let compact_file = app.data_dir.join(COMPACT_WINDOW_FILE);
    if compact && full_window.is_none() {
        *full_window = Some(SavedWindow::of(&window)?);
        window.unmaximize()?;
        window.set_min_size(Some(COMPACT_SIZE))?;
        window.set_size(COMPACT_SIZE)?;
        window.set_maximizable(false)?;
        if let Some(saved) = SavedWindow::load(&compact_file) {
            saved.restore(&window)?;
        }
    } else if !compact {
        if let Some(saved) = full_window.take() {
            SavedWindow::of(&window)?.save(&compact_file);
            window.set_maximizable(true)?;
            window.set_min_size(Some(FULL_MIN_SIZE))?;
            saved.restore(&window)?;
        }
    }
    window.set_always_on_top(compact && on_top)
}

#[tauri::command]
async fn now_playing(app: State<'_, App>, song: NowPlaying) -> Result<(), String> {
    if let Some(keys) = app.media_keys.lock().unwrap().as_mut() {
        keys.update(&song, || cover_file(&app, &song.track_id));
    }
    Ok(())
}

/// Windows wants the cover as a file. Keeps one: the current song's.
fn cover_file(app: &App, track_id: &str) -> Option<PathBuf> {
    let (mime, bytes) = library::read_cover(&app.track_path(track_id)?)
        .unwrap_or_else(|| ("image/png".into(), include_bytes!("../icons/128x128.png").to_vec()));
    let folder = app.data_dir.join("cover");
    let _ = fs::remove_dir_all(&folder);
    fs::create_dir_all(&folder).ok()?;
    let ending = if mime == "image/png" { "png" } else { "jpg" };
    let file = folder.join(format!("{track_id}.{ending}"));
    fs::write(&file, bytes).ok()?;
    Some(file)
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn save_window(window: &Window) {
    let app = window.state::<App>();
    let full_window = *app.full_window.lock().unwrap();
    if let Some(full) = full_window {
        full.save(&app.data_dir.join(FULL_WINDOW_FILE));
    }
    if window.is_minimized().unwrap_or(false) {
        return; // A minimized window has no useful size.
    }
    if let Ok(now) = SavedWindow::of(window) {
        now.save(&app.data_dir.join(if full_window.is_some() { COMPACT_WINDOW_FILE } else { FULL_WINDOW_FILE }));
    }
}

/// The logo for the title bar and the tray. The 16 px picture is drawn for
/// screens at 100%. Bigger scales look sharper with the 32 px one.
fn small_icon(window: &Window) -> Image<'static> {
    if window.scale_factor().unwrap_or(1.0) > 1.0 {
        include_image!("icons/32x32.png")
    } else {
        include_image!("icons/16x16.png")
    }
}

fn add_tray(app: &tauri::App, icon: Image<'static>) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("show", "Show / Hide")?,
            &item("toggle", "Play / Pause")?,
            &item("next", "Next")?,
            &item("prev", "Previous")?,
            &item("quit", "Quit")?,
        ],
    )?;
    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("Armori")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => match app.get_window("main") {
                Some(window) if window.is_visible().unwrap_or(false) => drop(window.hide()),
                _ => show_window(app),
            },
            "toggle" => media_keys::press(app, "toggle", None),
            "next" => media_keys::press(app, "next", None),
            "prev" => media_keys::press(app, "prev", None),
            "quit" => {
                if let Some(window) = app.get_window("main") {
                    save_window(&window);
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn open_window(app: &tauri::App, data_dir: &Path) -> tauri::Result<Window> {
    let window = WindowBuilder::new(app, "main")
        .title("Armori")
        .inner_size(FULL_SIZE.width, FULL_SIZE.height)
        .min_inner_size(FULL_MIN_SIZE.width, FULL_MIN_SIZE.height)
        .background_color(BACKGROUND)
        .build()?;
    if let Some(saved) = SavedWindow::load(&data_dir.join(FULL_WINDOW_FILE)) {
        let _ = saved.restore(&window);
    }

    // Google sign-in stays in this folder on this computer.
    let browser_data = data_dir.join("webview2");
    let size = window.inner_size()?;
    window.add_child(
        WebviewBuilder::new(SHELL, WebviewUrl::App("index.html".into()))
            .data_directory(browser_data.clone())
            .additional_browser_args(BROWSER_ARGS)
            .background_color(BACKGROUND)
            .on_navigation(|url| matches!(url.host_str(), Some("tauri.localhost" | "localhost")))
            .auto_resize(),
        LogicalPosition::new(0.0, 0.0),
        size,
    )?;

    let handle = app.handle().clone();
    let page = window.add_child(
        WebviewBuilder::new(YTM, WebviewUrl::External(ytm::HOME.parse().unwrap()))
            .data_directory(browser_data)
            .additional_browser_args(BROWSER_ARGS)
            .background_color(BACKGROUND)
            .initialization_script(include_str!("../bridge/ytm_bridge.js"))
            .on_navigation(ytm::is_allowed_page)
            .on_new_window(move |url, _| {
                // No second windows. Sign-in links open in the tab itself.
                if ytm::is_allowed_page(&url) {
                    if let Some(page) = handle.get_webview(YTM) {
                        let _ = handle.run_on_main_thread(move || drop(page.navigate(url)));
                    }
                }
                NewWindowResponse::Deny
            })
            .on_download(|_, _| false),
        LogicalPosition::new(0.0, 44.0),
        size,
    )?;
    page.hide()?; // The shell shows it once it knows the exact place.
    Ok(window)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_window(app)))
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("localaudio", |context, request, responder| {
            let app = context.app_handle().clone();
            let from_shell = context.webview_label() == SHELL;
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(serve_audio(&app.state::<App>(), from_shell, &request));
            });
        })
        .invoke_handler(tauri::generate_handler![
            pick_music_folders,
            load_library_state,
            save_playlists,
            scan_music_folders,
            get_track_artwork,
            ytm_state,
            ytm_transport,
            set_ytm_area,
            set_compact,
            now_playing
        ])
        .setup(|app| {
            // Tests set YTM_PLAYER_DATA_DIR, so they never touch the real library or sign-in.
            let data_dir = match std::env::var_os("YTM_PLAYER_DATA_DIR") {
                Some(folder) => folder.into(),
                None => app.path().app_local_data_dir()?,
            };
            fs::create_dir_all(&data_dir)?;
            app.manage(App {
                library: Mutex::new(library::load_library(&data_dir.join("library.json"))),
                media_keys: Mutex::new(None),
                full_window: Mutex::new(None),
                data_dir: data_dir.clone(),
            });
            let window = open_window(app, &data_dir)?;
            *app.state::<App>().media_keys.lock().unwrap() = MediaKeys::new(&window);
            let icon = small_icon(&window);
            window.set_icon(icon.clone())?;
            add_tray(app, icon)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // The X only hides the window. "Quit" in the tray menu closes the app.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                save_window(window);
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("could not start the app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_our_page_gets_sound_and_only_from_library_songs() {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("song.wav"), b"RIFF-something").unwrap();
        fs::write(folder.path().join("secret.txt"), b"private").unwrap();
        let tracks = library::scan_folders(&[folder.path().to_string_lossy().into_owned()], &[]);
        let id = tracks[0].id.clone();
        let app = App {
            data_dir: folder.path().into(),
            library: Mutex::new(LibraryState { tracks, ..Default::default() }),
            media_keys: Mutex::new(None),
            full_window: Mutex::new(None),
        };
        let ask = |from_shell: bool, path: &str| {
            let request = http::Request::builder().uri(format!("http://localaudio.localhost/{path}")).body(Vec::new()).unwrap();
            serve_audio(&app, from_shell, &request)
        };

        let song = ask(true, &id);
        assert_eq!((song.status().as_u16(), song.body().as_slice()), (206, b"RIFF-something".as_slice()));
        assert_eq!(ask(false, &id).status(), 403, "the YouTube Music page must not read songs");
        for path in ["secret.txt", "..%2Fsecret.txt", "C:/Windows/win.ini", ""] {
            assert_eq!(ask(true, path).status(), 404, "{path}");
        }
    }
}
