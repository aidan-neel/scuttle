//! Thin IPC handlers: decode input, call one shell service, map the error to a message.
#![allow(
    clippy::needless_pass_by_value,
    reason = "Tauri hands command arguments over by value"
)]

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State, Url, WebviewWindow, Window};

use crate::background::{self, CloseSource};
use crate::background_service::{FIXED, ServiceState};
use crate::bridge::DesktopInfo;
use crate::file_save::{self, SaveFileInput, SavedFile};
use crate::lens::{LensCaptureSession, LensSubmitPayload, LensTargetInput};
use crate::runtime_pref::{BackendMode, RuntimeState};
use crate::server::ServerHandle;
use crate::shell::Shell;
use crate::update_state::UpdateState;
use crate::update_track::Track;
use crate::voice::{HudState, ShortcutInput, ShortcutResult};
use crate::window::{self, WindowState, ZoomStep};

type Reply<T> = Result<T, String>;

fn failed(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[tauri::command]
pub fn get_desktop_info(shell: State<'_, Shell>) -> DesktopInfo {
    shell.desktop_info()
}

/// What the boot screen needs to decide between waiting, redirecting, and offering a retry.
#[tauri::command]
pub fn get_boot_state(shell: State<'_, Shell>) -> Value {
    let server = shell.runtime().and_then(|runtime| runtime.server());
    boot_state(
        server.as_ref(),
        &shell.runtime_state(),
        shell.flavor.as_str(),
    )
}

fn boot_state(server: Option<&ServerHandle>, runtime: &RuntimeState, flavor: &str) -> Value {
    json!({
        "entryUrl": server.map(ServerHandle::entry_url),
        "error": runtime.error,
        "switching": runtime.switching,
        "flavor": flavor,
    })
}

#[test]
fn boot_waits_then_signs_in_on_first_navigation() -> Result<(), serde_json::Error> {
    let state = RuntimeState::default();
    assert!(boot_state(None, &state, "stable")["entryUrl"].is_null());
    let server = ServerHandle::attached(serde_json::from_value(json!({
        "url": "http://127.0.0.1:4312", "dbPath": "test.sqlite", "pid": 1,
        "instance": "test", "token": "test-token"
    }))?);
    assert_eq!(
        boot_state(Some(&server), &state, "stable")["entryUrl"],
        "http://127.0.0.1:4312/auth/login?token=test-token"
    );
    Ok(())
}

#[tauri::command]
pub async fn open_external(app: AppHandle, url: String) -> Reply<()> {
    let parsed = Url::parse(&url).map_err(|_| format!("{url} is not a valid link."))?;
    if !matches!(parsed.scheme(), "http" | "https" | "mailto") {
        return Err(format!(
            "Scuttle only opens web and mail links, not {}.",
            parsed.scheme()
        ));
    }

    let opened = tauri::async_runtime::spawn_blocking(move || {
        window::open_in_browser(&app, parsed.as_str())
    });

    opened.await.map_err(failed)?
}

#[tauri::command]
pub async fn open_folder(app: AppHandle, path: String) -> Reply<()> {
    let opened = tauri::async_runtime::spawn_blocking(move || window::open_folder(&app, &path));

    opened.await.map_err(failed)?
}

#[tauri::command]
pub async fn save_file(app: AppHandle, input: SaveFileInput) -> Reply<SavedFile> {
    let dir = app.path().download_dir().map_err(failed)?;
    let saved = tauri::async_runtime::spawn_blocking(move || file_save::save(&dir, &input));

    saved.await.map_err(failed)?.map_err(failed)
}

#[tauri::command]
pub async fn minimize_window(window: Window) -> Reply<()> {
    window.minimize().map_err(failed)
}

#[tauri::command]
pub async fn toggle_maximize_window(window: Window) -> Reply<()> {
    if window.is_maximized().map_err(failed)? {
        window.unmaximize().map_err(failed)
    } else {
        window.maximize().map_err(failed)
    }
}

#[tauri::command]
pub async fn close_window(app: AppHandle) -> Reply<()> {
    background::close_main(&app, CloseSource::TitlebarButton);

    Ok(())
}

#[tauri::command]
pub async fn start_window_drag(window: Window) -> Reply<()> {
    window.start_dragging().map_err(failed)
}

#[tauri::command]
pub async fn get_window_state(window: Window) -> WindowState {
    window::window_state(&window)
}

#[tauri::command]
pub async fn set_zoom(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    step: ZoomStep,
) -> Reply<f64> {
    shell.zoom.step(&window, step).map_err(failed)
}

#[tauri::command]
pub fn get_update_state(shell: State<'_, Shell>) -> UpdateState {
    shell.updater.state()
}

#[tauri::command]
pub async fn check_for_update(shell: State<'_, Shell>) -> Reply<UpdateState> {
    Ok(shell.updater.check(false).await)
}

#[tauri::command]
pub async fn download_update(shell: State<'_, Shell>) -> Reply<UpdateState> {
    shell.updater.download().await
}

#[tauri::command]
pub async fn apply_update(shell: State<'_, Shell>) -> Reply<()> {
    shell.updater.apply().await
}

#[tauri::command]
pub async fn set_update_track(shell: State<'_, Shell>, track: Track) -> Reply<UpdateState> {
    shell.updater.set_track(track).await
}

#[tauri::command]
pub async fn set_voice_global_shortcut(
    app: AppHandle,
    shell: State<'_, Shell>,
    input: ShortcutInput,
) -> Reply<ShortcutResult> {
    let _permit = shell.shortcut_changes.acquire().await.map_err(failed)?;
    if shell.lens.owns(&input) {
        return Ok(ShortcutResult {
            registered: false,
            accelerator: input.accelerator,
        });
    }

    Ok(shell.voice.set_shortcut(&app, &input))
}

#[tauri::command]
pub async fn set_voice_hud_state(
    app: AppHandle,
    shell: State<'_, Shell>,
    state: HudState,
) -> Reply<()> {
    shell.voice.set_hud(&app, state);

    Ok(())
}

#[tauri::command]
pub async fn set_lens_global_shortcut(
    app: AppHandle,
    shell: State<'_, Shell>,
    input: ShortcutInput,
) -> Reply<ShortcutResult> {
    let _permit = shell.shortcut_changes.acquire().await.map_err(failed)?;

    Ok(shell.lens.set_shortcut(&app, &input))
}

#[tauri::command]
pub async fn set_lens_target(shell: State<'_, Shell>, target: LensTargetInput) -> Reply<()> {
    shell.lens.set_target(target);

    Ok(())
}

#[tauri::command]
pub async fn trigger_lens_capture(app: AppHandle, shell: State<'_, Shell>) -> Reply<()> {
    shell.lens.trigger(&app).await
}

#[tauri::command]
pub async fn get_lens_session(shell: State<'_, Shell>) -> Reply<Option<LensCaptureSession>> {
    Ok(shell.lens.session())
}

#[tauri::command]
pub async fn reveal_lens_overlay(
    app: AppHandle,
    shell: State<'_, Shell>,
    session_id: String,
) -> Reply<()> {
    shell.lens.reveal(&app, &session_id).await
}

#[tauri::command]
pub async fn submit_lens_capture(
    app: AppHandle,
    shell: State<'_, Shell>,
    payload: LensSubmitPayload,
) -> Reply<()> {
    shell.lens.submit(&app, payload).await
}

#[tauri::command]
pub async fn cancel_lens_capture(app: AppHandle, shell: State<'_, Shell>) -> Reply<()> {
    shell.lens.cancel(&app).await
}

#[tauri::command]
pub fn get_runtime_state(shell: State<'_, Shell>) -> RuntimeState {
    shell.runtime_state()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePreferenceInput {
    mode: BackendMode,
    #[serde(default)]
    wsl_distro: Option<String>,
}

#[tauri::command]
pub async fn set_runtime_preference(
    shell: State<'_, Shell>,
    input: RuntimePreferenceInput,
) -> Reply<RuntimeState> {
    match shell.runtime() {
        Some(runtime) => runtime.set_preference(input.mode, input.wsl_distro).await,
        None => Err("This window uses a fixed server, so the backend cannot be switched.".into()),
    }
}

#[tauri::command]
pub async fn restart_backend(shell: State<'_, Shell>) -> Reply<RuntimeState> {
    match shell.runtime() {
        Some(runtime) => runtime.restart().await,
        None => Err("This window uses a fixed server, so the backend cannot be restarted.".into()),
    }
}

#[tauri::command]
pub fn retry_backend(shell: State<'_, Shell>) {
    if let Some(runtime) = shell.runtime() {
        runtime.retry_now();
    }
}

#[tauri::command]
pub async fn report_renderer_error(shell: State<'_, Shell>, report: Value) -> Reply<()> {
    shell.log.error("renderer-error", &report);

    Ok(())
}

#[tauri::command]
pub fn get_keep_running_in_background(shell: State<'_, Shell>) -> bool {
    shell.background.keep_running()
}

#[tauri::command]
pub fn set_keep_running_in_background(shell: State<'_, Shell>, enabled: bool) -> Reply<bool> {
    shell.background.set_keep_running(enabled).map_err(|error| {
        format!("Could not save the background setting, so it is unchanged: {error}")
    })
}

#[tauri::command]
pub async fn get_background_service_state(shell: State<'_, Shell>) -> Reply<ServiceState> {
    Ok(shell.runtime().map_or_else(
        || ServiceState::unsupported(FIXED),
        |runtime| runtime.service_state(),
    ))
}

#[tauri::command]
pub async fn set_background_service_enabled(
    shell: State<'_, Shell>,
    enabled: bool,
) -> Reply<ServiceState> {
    match shell.runtime() {
        Some(runtime) => runtime.set_service(enabled).await,
        None => Ok(ServiceState::unsupported(FIXED)),
    }
}
