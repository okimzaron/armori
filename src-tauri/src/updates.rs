//! Armori keeps itself up to date. In the background it looks for a newer
//! version, downloads it and checks its signature. The new version goes in when
//! the user presses "Update" in the bottom bar, or else when they quit the app.
//! Where it looks, and the public key, are in `tauri.conf.json`.

use std::{sync::Mutex, thread, time::Duration};

use tauri::{async_runtime::block_on, AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const FIRST_LOOK: Duration = Duration::from_secs(10); // lets the app start first
const LOOK_AGAIN: Duration = Duration::from_secs(4 * 60 * 60);

/// The installer that was downloaded and checked, once there is one.
#[derive(Default)]
pub struct Updates(Mutex<Option<(Update, Vec<u8>)>>);

pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        thread::sleep(FIRST_LOOK);
        loop {
            // No internet is normal. The next look will find the update.
            if let Err(error) = block_on(look(&app)) {
                eprintln!("could not get an update: {error}");
            }
            thread::sleep(LOOK_AGAIN);
        }
    });
}

async fn look(app: &AppHandle) -> tauri_plugin_updater::Result<()> {
    let Some(update) = app.updater()?.check().await? else { return Ok(()) };
    let updates = app.state::<Updates>();
    let have = updates.0.lock().unwrap().as_ref().map(|(ready, _)| ready.version.clone());
    if have.as_ref() == Some(&update.version) {
        return Ok(());
    }
    let installer = update.download(|_, _| {}, || {}).await?; // refuses a wrong signature
    let version = update.version.clone();
    *updates.0.lock().unwrap() = Some((update, installer));
    let _ = app.emit_to(crate::SHELL, "update-ready", version);
    Ok(())
}

/// Starts the installer and ends the app, so this only returns when there is
/// nothing to install or when it went wrong.
pub fn install(app: &AppHandle, restart: bool) -> Result<(), String> {
    let ready = app.state::<Updates>().0.lock().unwrap().clone();
    let (update, installer) = ready.ok_or("There is no update to install")?;
    if let Some(window) = app.get_window("main") {
        crate::save_window(&window);
    }
    update.restart_after_install(restart).install(installer).map_err(|e| format!("The update did not start: {e}"))
}
