// Listing the commands here switches on permission checks for them, so a page
// can only call what its file in `capabilities/` allows.
const COMMANDS: &[&str] = &[
    "pick_music_folders",
    "load_library_state",
    "save_playlists",
    "scan_music_folders",
    "get_track_artwork",
    "get_track_lyrics",
    "ytm_state",
    "ytm_transport",
    "set_ytm_area",
    "set_window",
    "now_playing",
    "install_update",
    "download_song",
    "stop_download",
    "open_download_folder",
    "tell_xenith",
    "answer_xenith",
];

fn main() {
    println!("cargo:rerun-if-changed=bridge/ytm_bridge.js");
    if !std::path::Path::new("bridge/ytm_bridge.js").exists() {
        panic!("Run `npm.cmd run build` first: it makes bridge/ytm_bridge.js");
    }
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS))
            .windows_attributes(tauri_build::WindowsAttributes::new().app_manifest(include_str!("app-manifest.xml"))),
    )
    .expect("tauri build script failed");
}
