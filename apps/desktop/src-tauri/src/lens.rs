use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, EventTarget, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tokio::sync::Semaphore;

use crate::file_save::decode_base64;
use crate::lens_capture::{self, LensCrop, LensMonitorBounds, LensWindowBounds};
use crate::shell::Shell;
use crate::voice::{ShortcutInput, ShortcutResult, to_hotkey};
use crate::window::MAIN_LABEL;

mod overlay;

pub use overlay::{OVERLAY_SCHEME, serve_overlay};
use overlay::{overlay_window, send_session, window_error};

pub const LENS_LABEL: &str = "lens";
/// A hidden overlay still holds a whole webview, so it is closed once Lens has been quiet this long.
const OVERLAY_IDLE_CLOSE: Duration = Duration::from_secs(120);
pub const SESSION_EVENT: &str = "scuttle://lens-session";
pub const SUBMIT_EVENT: &str = "scuttle://lens-submit";
pub const ERROR_EVENT: &str = "scuttle://lens-error";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LensBox {
    id: String,
    index: u32,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    note: String,
}

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LensTargetInput {
    thread_id: Option<String>,
    thread_title: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LensCaptureSession {
    session_id: String,
    captured_at: String,
    app_name: String,
    window_title: String,
    pid: u32,
    image_base64: &'static str,
    image_url: String,
    crop: LensCrop,
    crop_width: u32,
    crop_height: u32,
    image_width: u32,
    image_height: u32,
    window_bounds: LensWindowBounds,
    monitor_bounds: LensMonitorBounds,
    target_thread_id: Option<String>,
    target_thread_title: Option<String>,
}

impl LensCaptureSession {
    fn fit_event(&mut self) -> Result<(), String> {
        while serde_json::to_vec(&self).map_err(|e| e.to_string())?.len() >= 1024 {
            let label = [&mut self.app_name, &mut self.window_title]
                .into_iter()
                .chain(self.target_thread_title.iter_mut())
                .max_by_key(|text| text.len())
                .filter(|text| !text.is_empty())
                .ok_or("Lens cannot fit the target thread ID in a capture event.")?;
            label.truncate(label.floor_char_boundary(label.len() / 2));
        }

        Ok(())
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LensSubmitPayload {
    session_id: String,
    image_base64: String,
    mime_type: String,
    app_name: String,
    window_title: String,
    boxes: Vec<LensBox>,
    prompt: String,
    target_thread_id: Option<String>,
}

struct ActiveSession {
    capture: LensCaptureSession,
    png: Vec<u8>,
    revealed: bool,
}

pub struct Lens {
    shortcut: Mutex<Option<Shortcut>>,
    target: Mutex<LensTargetInput>,
    session: Mutex<Option<ActiveSession>>,
    creation: tokio::sync::Mutex<()>,
    transitions: Semaphore,
    hides: AtomicU64,
    disposed: AtomicBool,
}

impl Default for Lens {
    fn default() -> Self {
        Self {
            shortcut: Mutex::default(),
            target: Mutex::default(),
            session: Mutex::default(),
            creation: tokio::sync::Mutex::default(),
            transitions: Semaphore::new(1),
            hides: AtomicU64::new(0),
            disposed: AtomicBool::new(false),
        }
    }
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn accelerator(input: &ShortcutInput) -> Option<&str> {
    let key = input
        .accelerator
        .as_deref()
        .unwrap_or("CommandOrControl+Shift+Space")
        .trim();

    (input.enabled && !key.is_empty()).then_some(key)
}

fn on_shortcut(app: &AppHandle, _: &Shortcut, event: tauri_plugin_global_shortcut::ShortcutEvent) {
    if event.state != ShortcutState::Pressed {
        return;
    }

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let shell = app.state::<Shell>();
        let _ = shell.lens.trigger(&app).await;
    });
}

impl Lens {
    pub fn owns(&self, input: &ShortcutInput) -> bool {
        input.enabled
            && input
                .accelerator
                .as_deref()
                .and_then(|key| to_hotkey(key).parse().ok())
                .is_some_and(|key: Shortcut| Some(key) == *locked(&self.shortcut))
    }

    pub fn set_shortcut(&self, app: &AppHandle, input: &ShortcutInput) -> ShortcutResult {
        let shortcuts = app.global_shortcut();
        let wanted = accelerator(input);
        let next = wanted.and_then(|key| to_hotkey(key).parse::<Shortcut>().ok());
        let previous = *locked(&self.shortcut);
        let mut result = ShortcutResult {
            registered: false,
            accelerator: wanted.map(str::to_owned),
        };

        if previous == next && next.is_some_and(|key| shortcuts.is_registered(key)) {
            result.registered = true;
            return result;
        }

        if let Some(key) = previous {
            if shortcuts.unregister(key).is_err() {
                return result;
            }
            *locked(&self.shortcut) = None;
        }

        if let Some(key) = next
            && !shortcuts.is_registered(key)
            && shortcuts.on_shortcut(key, on_shortcut).is_ok()
        {
            *locked(&self.shortcut) = Some(key);
            result.registered = true;
        }

        result
    }

    pub fn set_target(&self, target: LensTargetInput) {
        *locked(&self.target) = target;
    }

    pub fn session(&self) -> Option<LensCaptureSession> {
        locked(&self.session)
            .as_ref()
            .map(|active| active.capture.clone())
    }

    async fn ensure_overlay(&self, app: &AppHandle) -> Result<(), String> {
        let _creating = self.creation.lock().await;
        if self.disposed.load(Ordering::Acquire) || app.get_webview_window(LENS_LABEL).is_some() {
            return Ok(());
        }

        let window = overlay::create(app)?;
        if self.disposed.load(Ordering::Acquire) {
            window.destroy().map_err(window_error)?;
        }

        Ok(())
    }

    pub async fn trigger(&self, app: &AppHandle) -> Result<(), String> {
        let Ok(_permit) = self.transitions.try_acquire() else {
            return Ok(());
        };

        let result = self.toggle(app).await;
        if let Err(message) = &result {
            self.fail(app, message);
        }

        result
    }

    fn fail(&self, app: &AppHandle, message: &str) {
        let _ = self.hide(app);
        let _ = app.emit_to(
            EventTarget::webview_window(MAIN_LABEL),
            ERROR_EVENT,
            json!({ "message": message }),
        );
    }

    async fn toggle(&self, app: &AppHandle) -> Result<(), String> {
        if locked(&self.session).is_some() && app.get_webview_window(LENS_LABEL).is_some() {
            return self.hide(app);
        }

        let target = locked(&self.target).clone();
        let now = OffsetDateTime::now_utc();
        let session_id = format!("{}-{}", std::process::id(), now.unix_timestamp_nanos());
        let handle = app.clone();
        let capture = tauri::async_runtime::spawn_blocking(move || lens_capture::capture(&handle))
            .await
            .map_err(|error| format!("Lens capture stopped: {error}"))??;

        if self.disposed.load(Ordering::Acquire) {
            return Ok(());
        }

        let bounds = capture.overlay_bounds;
        let mut session = LensCaptureSession {
            captured_at: now.format(&Rfc3339).map_err(|error| error.to_string())?,
            app_name: capture.window.app_name,
            window_title: capture.window.window_title,
            pid: capture.window.pid,
            image_base64: "",
            image_url: format!("/capture/{session_id}.png"),
            session_id,
            crop: capture.crop,
            crop_width: capture.crop_width,
            crop_height: capture.crop_height,
            image_width: capture.width,
            image_height: capture.height,
            window_bounds: capture.window.bounds,
            monitor_bounds: capture.monitor_bounds,
            target_thread_id: target.thread_id,
            target_thread_title: target.thread_title,
        };

        session.fit_event()?;
        self.ensure_overlay(app).await?;
        let window = overlay_window(app)?;

        overlay::place(&window, bounds)?;
        *locked(&self.session) = Some(ActiveSession {
            capture: session.clone(),
            png: capture.png,
            revealed: false,
        });
        send_session(&window, Some(&session)).map_err(window_error)?;

        let app = app.clone();
        let session_id = session.session_id;
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(3)).await;
            let shell = app.state::<Shell>();
            let lens = &shell.lens;
            if let Ok(_permit) = lens.transitions.acquire().await
                && lens.pending_reveal(&session_id)
            {
                lens.fail(
                    &app,
                    "Lens timed out loading the screenshot. Capture the window again.",
                );
            }
        });

        Ok(())
    }

    fn pending_reveal(&self, session_id: &str) -> bool {
        !self.disposed.load(Ordering::Acquire)
            && locked(&self.session)
                .as_ref()
                .is_some_and(|active| active.capture.session_id == session_id && !active.revealed)
    }

    pub async fn reveal(&self, app: &AppHandle, session_id: &str) -> Result<(), String> {
        let _permit = self
            .transitions
            .acquire()
            .await
            .map_err(|e| e.to_string())?;
        if !self.pending_reveal(session_id) {
            return Ok(());
        }

        let window = overlay_window(app)?;
        window.set_always_on_top(true).map_err(window_error)?;

        // Tao otherwise defers GTK focus until after the hidden window's first draw.
        #[cfg(target_os = "linux")]
        window.set_focusable(true).map_err(window_error)?;

        window.show().map_err(window_error)?;
        window.set_skip_taskbar(true).map_err(window_error)?;
        window.set_focus().map_err(window_error)?;
        if let Some(active) = locked(&self.session).as_mut() {
            active.revealed = true;
        }

        Ok(())
    }

    pub async fn submit(
        &self,
        app: &AppHandle,
        mut payload: LensSubmitPayload,
    ) -> Result<(), String> {
        let _permit = self
            .transitions
            .acquire()
            .await
            .map_err(|e| e.to_string())?;
        self.prepare_submit(&mut payload)?;
        self.hide(app)?;

        app.emit_to(
            EventTarget::webview_window(MAIN_LABEL),
            SUBMIT_EVENT,
            &payload,
        )
        .map_err(|error| format!("Could not send the Lens capture to Scuttle: {error}"))?;

        if payload.target_thread_id.is_none() {
            crate::window::focus_main(app);
        }

        Ok(())
    }

    fn prepare_submit(&self, payload: &mut LensSubmitPayload) -> Result<(), String> {
        let (width, height) = {
            let active = locked(&self.session);
            let session = active
                .as_ref()
                .map(|active| &active.capture)
                .filter(|s| s.session_id == payload.session_id)
                .ok_or("This Lens session has ended. Capture the window again.")?;
            payload
                .target_thread_id
                .clone_from(&session.target_thread_id);
            payload.app_name.clone_from(&session.app_name);
            payload.window_title.clone_from(&session.window_title);

            (session.crop_width, session.crop_height)
        };

        if payload.mime_type != "image/png" {
            return Err("Lens annotations must be submitted as a PNG.".into());
        }

        let bytes = decode_base64(&payload.image_base64).map_err(|e| e.to_string())?;
        let (w, h) = lens_capture::png_dimensions(&bytes)?;
        if w.abs_diff(width) > 2 || h.abs_diff(height) > 2 {
            return Err("Lens needs the active window crop. Capture the window again.".into());
        }

        Ok(())
    }

    pub async fn cancel(&self, app: &AppHandle) -> Result<(), String> {
        let _permit = self
            .transitions
            .acquire()
            .await
            .map_err(|e| e.to_string())?;

        self.hide(app)
    }

    fn hide(&self, app: &AppHandle) -> Result<(), String> {
        *locked(&self.session) = None;
        if let Some(window) = app.get_webview_window(LENS_LABEL) {
            window.hide().map_err(window_error)?;
            send_session(&window, None).map_err(window_error)?;
            self.close_when_idle(app);
        }

        Ok(())
    }

    fn close_when_idle(&self, app: &AppHandle) {
        let hidden = self.hides.fetch_add(1, Ordering::AcqRel) + 1;
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(OVERLAY_IDLE_CLOSE).await;
            let shell = app.state::<Shell>();
            let lens = &shell.lens;
            let Ok(_permit) = lens.transitions.acquire().await else {
                return;
            };
            if lens.idle_since(hidden)
                && let Some(window) = app.get_webview_window(LENS_LABEL)
            {
                let _ = window.destroy();
            }
        });
    }

    fn idle_since(&self, hidden: u64) -> bool {
        self.hides.load(Ordering::Acquire) == hidden && locked(&self.session).is_none()
    }

    pub fn dispose(app: &AppHandle) {
        let shell = app.state::<Shell>();
        shell.lens.disposed.store(true, Ordering::Release);
        shell.lens.transitions.close();
        #[cfg(windows)]
        lens_capture::windows::dispose();
        let previous = locked(&shell.lens.shortcut).take();

        if let Some(key) = previous {
            let _ = app.global_shortcut().unregister(key);
        }

        *locked(&shell.lens.session) = None;
        if let Some(window) = app.get_webview_window(LENS_LABEL) {
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_overlay_hidden_again_waits_for_the_later_close() {
        let lens = Lens::default();
        lens.hides.store(2, Ordering::Release);

        assert!(!lens.idle_since(1));
        assert!(lens.idle_since(2));
    }

    #[test]
    fn shortcut_defaults_only_when_enabled_and_matches_voice_aliases() -> Result<(), String> {
        let lens = Lens::default();
        let mut input = ShortcutInput {
            enabled: true,
            accelerator: None,
        };
        assert_eq!(accelerator(&input), Some("CommandOrControl+Shift+Space"));
        *locked(&lens.shortcut) = Some(
            "Control+Enter"
                .parse::<Shortcut>()
                .map_err(|e| e.to_string())?,
        );
        input.accelerator = Some("Control+Return".into());
        assert!(lens.owns(&input));
        input.enabled = false;
        assert!(!lens.owns(&input));
        assert_eq!(accelerator(&input), None);

        Ok(())
    }
}
