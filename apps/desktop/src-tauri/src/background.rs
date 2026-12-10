use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

use crate::bridge::{MOVED_TO_BACKGROUND_EVENT, Platform};
use crate::shell::Shell;
use crate::window::MAIN_LABEL;

const FILE_NAME: &str = "desktop-background.json";

/// Where a request to close the main window came from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseSource {
    /// Scuttle's own titlebar X on Windows and Linux.
    TitlebarButton,
    /// The OS: Alt+F4, the taskbar's Close window, `WM_CLOSE`, or the macOS red traffic light.
    Native,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseAction {
    Hide,
    Quit,
}

/// Our X button hides. A native close quits on Windows and Linux, so Alt+F4 always stops
/// everything, and hides on macOS, where Cmd+Q is the quit and closing a window never is.
pub const fn close_action(
    source: CloseSource,
    platform: Platform,
    keep_running: bool,
) -> CloseAction {
    if !keep_running {
        return CloseAction::Quit;
    }

    match (source, platform) {
        (CloseSource::TitlebarButton, _) | (CloseSource::Native, Platform::Darwin) => {
            CloseAction::Hide
        }
        (CloseSource::Native, Platform::Win32 | Platform::Linux) => CloseAction::Quit,
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedBackground {
    keep_running: bool,
}

/// On unless the user turned it off: a missing or unreadable file keeps Bots running.
pub fn read_keep_running(dir: &Path) -> bool {
    fs::read_to_string(dir.join(FILE_NAME))
        .ok()
        .and_then(|text| serde_json::from_str::<SavedBackground>(&text).ok())
        .is_none_or(|saved| saved.keep_running)
}

pub fn write_keep_running(dir: &Path, keep_running: bool) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;

    fs::write(
        dir.join(FILE_NAME),
        serde_json::to_vec(&SavedBackground { keep_running })?,
    )
}

/// The keep-running preference and whether this session has told the page it went to the
/// background yet.
pub struct Background {
    dir: PathBuf,
    keep_running: AtomicBool,
    announced: AtomicBool,
}

impl Background {
    pub fn load(dir: PathBuf) -> Self {
        let keep_running = read_keep_running(&dir);

        Self {
            dir,
            keep_running: AtomicBool::new(keep_running),
            announced: AtomicBool::new(false),
        }
    }

    pub fn keep_running(&self) -> bool {
        self.keep_running.load(Ordering::SeqCst)
    }

    pub fn set_keep_running(&self, keep_running: bool) -> std::io::Result<bool> {
        write_keep_running(&self.dir, keep_running)?;
        self.keep_running.store(keep_running, Ordering::SeqCst);

        Ok(keep_running)
    }

    fn hide(&self, app: &AppHandle, shell: &Shell) {
        shell.frames.flush();
        if let Some(window) = app.get_webview_window(MAIN_LABEL) {
            let _ = window.hide();
        }
        shell.log.info("moved-to-background", &json!({}));
        if !self.announced.swap(true, Ordering::SeqCst) {
            let _ = app.emit(MOVED_TO_BACKGROUND_EVENT, ());
        }
    }
}

/// Hides the main window or quits Scuttle, by where the close came from and the preference.
pub fn close_main(app: &AppHandle, source: CloseSource) {
    let Some(shell) = app.try_state::<Shell>() else {
        return;
    };

    match close_action(source, shell.platform, shell.background.keep_running()) {
        CloseAction::Hide => shell.background.hide(app, &shell),
        CloseAction::Quit => shell.quit(app),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    #[test]
    fn keeps_running_by_default_and_round_trips_the_choice() -> std::io::Result<()> {
        let dir = scratch_dir("background");

        assert!(read_keep_running(&dir));
        write_keep_running(&dir, false)?;
        assert!(!read_keep_running(&dir));
        write_keep_running(&dir, true)?;
        assert!(read_keep_running(&dir));
        fs::write(dir.join(FILE_NAME), "{not json")?;
        assert!(read_keep_running(&dir));
        fs::write(dir.join(FILE_NAME), r#"{"keepRunning":"no"}"#)?;
        assert!(read_keep_running(&dir));
        let _ = fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn the_titlebar_button_hides_and_a_native_close_quits_on_windows_and_linux() {
        for platform in [Platform::Win32, Platform::Linux] {
            assert_eq!(
                close_action(CloseSource::TitlebarButton, platform, true),
                CloseAction::Hide
            );
            assert_eq!(
                close_action(CloseSource::Native, platform, true),
                CloseAction::Quit
            );
        }
    }

    #[test]
    fn the_red_traffic_light_hides_on_macos() {
        assert_eq!(
            close_action(CloseSource::Native, Platform::Darwin, true),
            CloseAction::Hide
        );
        assert_eq!(
            close_action(CloseSource::TitlebarButton, Platform::Darwin, true),
            CloseAction::Hide
        );
    }

    #[test]
    fn every_close_quits_when_the_preference_is_off() {
        for platform in [Platform::Win32, Platform::Linux, Platform::Darwin] {
            for source in [CloseSource::TitlebarButton, CloseSource::Native] {
                assert_eq!(
                    close_action(source, platform, false),
                    CloseAction::Quit,
                    "{source:?} on {platform:?}"
                );
            }
        }
    }
}
