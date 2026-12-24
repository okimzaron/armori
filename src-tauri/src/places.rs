//! The size and place of the window in its three forms: the full app, the small
//! player, and the small player filling a whole screen. Each one comes back the
//! way the user left it.

use std::{fs, path::Path};

use serde::{Deserialize, Serialize};
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, Window};

pub const FULL_SIZE: LogicalSize<f64> = LogicalSize::new(1040.0, 700.0);
pub const FULL_MIN_SIZE: LogicalSize<f64> = LogicalSize::new(820.0, 480.0); // YouTube's top bar still fits beside the EQ
const SMALL_SIZE: LogicalSize<f64> = LogicalSize::new(380.0, 140.0); // also the smallest it can be
const PANEL_MIN_SIZE: LogicalSize<f64> = LogicalSize::new(380.0, 360.0); // with the EQ or the lyrics open
const PANEL_HEIGHT: f64 = 560.0;

pub const FULL_FILE: &str = "window.json";
const SMALL_FILE: &str = "small_window.json";

/// What the page asks for.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    compact: bool,
    panel: bool, // the EQ or the lyrics are open in the small player
    full_screen: bool,
    on_top: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct SavedWindow {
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

    pub fn load(file: &Path) -> Option<Self> {
        serde_json::from_slice(&fs::read(file).ok()?).ok()
    }

    fn save(&self, file: &Path) {
        let _ = fs::write(file, serde_json::to_vec(self).unwrap_or_default());
    }

    /// Answers false when the screen it was on is no longer connected. The
    /// window then keeps the place it has.
    pub fn restore(&self, window: &Window) -> tauri::Result<bool> {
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
        Ok(visible)
    }
}

/// The small player before and after it grew to make room for a panel.
struct Grown {
    before: SavedWindow,
    after: SavedWindow,
}

impl Grown {
    /// Takes the extra height off again, unless the user picked another height.
    fn undo(&self, now: SavedWindow) -> SavedWindow {
        if now.height != self.after.height {
            return now;
        }
        SavedWindow { y: now.y + self.before.y - self.after.y, height: self.before.height, ..now }
    }
}

/// Remembers where to go back to.
#[derive(Default)]
pub struct WindowPlaces {
    full: Option<SavedWindow>,               // set while the small player is on
    before_panel: Option<Grown>,             // set while the small player has a panel open
    before_full_screen: Option<SavedWindow>, // set while the small player fills a screen
}

impl WindowPlaces {
    /// Makes the window look as asked, and tells if it fills a screen now.
    pub fn change(&mut self, window: &Window, look: &Look, data_dir: &Path) -> tauri::Result<bool> {
        let mut full_screen = look.compact && look.full_screen;
        if !full_screen && self.before_full_screen.take().is_some() {
            window.set_fullscreen(false)?;
        }

        if look.compact && self.full.is_none() {
            self.full = Some(SavedWindow::of(window)?);
            window.unmaximize()?;
            window.set_min_size(Some(SMALL_SIZE))?;
            window.set_maximizable(false)?;
            match SavedWindow::load(&data_dir.join(SMALL_FILE)) {
                // Never fill the main screen because the second one is unplugged.
                Some(saved) => full_screen &= saved.restore(window)?,
                None => window.set_size(SMALL_SIZE)?,
            }
        } else if !look.compact {
            if let Some(full) = self.full.take() {
                self.small_place(window)?.save(&data_dir.join(SMALL_FILE));
                self.before_panel = None;
                window.set_maximizable(true)?;
                window.set_min_size(Some(FULL_MIN_SIZE))?;
                full.restore(window)?;
            }
        }

        if look.compact && self.before_full_screen.is_none() {
            self.make_room(window, look.panel)?;
            if full_screen {
                self.before_full_screen = Some(SavedWindow::of(window)?);
                window.set_fullscreen(true)?;
            }
        }
        // On a whole screen, other windows must be able to go in front.
        window.set_always_on_top(look.compact && look.on_top && !full_screen)?;
        Ok(full_screen)
    }

    pub fn save(&self, window: &Window, data_dir: &Path) -> tauri::Result<()> {
        if let Some(full) = self.full {
            full.save(&data_dir.join(FULL_FILE));
        }
        if window.is_minimized()? {
            return Ok(()); // A minimized window has no useful size.
        }
        if self.full.is_some() {
            self.small_place(window)?.save(&data_dir.join(SMALL_FILE));
        } else {
            SavedWindow::of(window)?.save(&data_dir.join(FULL_FILE));
        }
        Ok(())
    }

    /// Where the small player goes without a panel and without full screen.
    fn small_place(&self, window: &Window) -> tauri::Result<SavedWindow> {
        let now = self.before_full_screen.map_or_else(|| SavedWindow::of(window), Ok)?;
        Ok(self.before_panel.as_ref().map_or(now, |grown| grown.undo(now)))
    }

    /// Makes the small player taller for a panel, and puts it back afterwards.
    fn make_room(&mut self, window: &Window, panel: bool) -> tauri::Result<()> {
        if panel == self.before_panel.is_some() {
            return Ok(());
        }
        let before = SavedWindow::of(window)?;
        let after = if panel {
            let Some(monitor) = window.current_monitor()? else { return Ok(()) };
            let area = monitor.work_area();
            let (top, bottom) = (area.position.y, area.position.y + area.size.height as i32);
            let title_bar = window.outer_size()?.height.saturating_sub(before.height);
            let wanted = (PANEL_HEIGHT * window.scale_factor()?) as u32;
            let (y, height) = grow(before.y, before.height, title_bar, wanted, top, bottom);
            SavedWindow { y, height, ..before }
        } else {
            self.small_place(window)?
        };
        window.set_min_size(Some(if panel { PANEL_MIN_SIZE } else { SMALL_SIZE }))?;
        if after != before {
            window.set_size(PhysicalSize::new(after.width, after.height))?;
            window.set_position(PhysicalPosition::new(after.x, after.y))?;
        }
        self.before_panel = panel.then_some(Grown { before, after });
        Ok(())
    }
}

/// The new top edge and height. A window low on the screen moves up, so that
/// its bottom stays above the taskbar.
fn grow(y: i32, height: u32, title_bar: u32, wanted: u32, top: i32, bottom: i32) -> (i32, u32) {
    let room = (bottom - top).max(0) as u32;
    let height = height.max(wanted.min(room.saturating_sub(title_bar)));
    let lowest = bottom - (height + title_bar) as i32;
    (if y > lowest { lowest.max(top) } else { y }, height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panel_never_pushes_the_window_off_the_screen() {
        assert_eq!(grow(100, 140, 30, 560, 0, 1040), (100, 560), "enough room below");
        assert_eq!(grow(850, 140, 30, 560, 0, 1040), (450, 560), "moves up near the bottom");
        assert_eq!(grow(100, 800, 30, 560, 0, 1040), (100, 800), "already tall enough");
        assert_eq!(grow(300, 140, 30, 560, 0, 400), (0, 370), "a very low screen");
        assert_eq!(grow(-200, 140, 30, 560, -1080, -40), (-630, 560), "a screen above the main one");
    }

    #[test]
    fn closing_a_panel_puts_the_small_player_back_where_it_was() {
        let before = SavedWindow { x: 10, y: 850, width: 380, height: 140, maximized: false };
        let grown = Grown { before, after: SavedWindow { y: 450, height: 560, ..before } };
        assert_eq!(grown.undo(grown.after), before);
        let moved = SavedWindow { x: 500, y: 300, ..grown.after };
        assert_eq!(grown.undo(moved), SavedWindow { x: 500, y: 700, ..before });
        let resized = SavedWindow { height: 700, ..grown.after };
        assert_eq!(grown.undo(resized), resized, "the user's own height stays");
    }
}
