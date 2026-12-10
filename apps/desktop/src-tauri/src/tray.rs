use tauri::menu::{Menu, MenuEvent, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::shell::Shell;
use crate::window;

const OPEN_ID: &str = "tray-open";
const QUIT_ID: &str = "tray-quit";

fn on_menu(app: &AppHandle, event: &MenuEvent) {
    match event.id().as_ref() {
        OPEN_ID => window::focus_main(app),
        QUIT_ID => {
            if let Some(shell) = app.try_state::<Shell>() {
                shell.quit(app);
            }
        }
        _ => {}
    }
}

/// Linux trays report no clicks, so "Open Scuttle" in the menu is the way back there.
fn on_icon(tray: &TrayIcon, event: &TrayIconEvent) {
    if let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state: MouseButtonState::Up,
        ..
    } = event
    {
        window::focus_main(tray.app_handle());
    }
}

/// The tray icon that keeps a hidden Scuttle reachable, with the build flavor's app icon.
pub fn install(app: &AppHandle) -> tauri::Result<TrayIcon> {
    let open = MenuItem::with_id(app, OPEN_ID, "Open Scuttle", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT_ID, "Quit Scuttle", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let builder = TrayIconBuilder::with_id("main")
        .tooltip("Scuttle")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu(app, &event))
        .on_tray_icon_event(|tray, event| on_icon(tray, &event));
    let builder = match app.default_window_icon() {
        Some(icon) => builder.icon(icon.clone()),
        None => builder,
    };

    builder.build(app)
}
