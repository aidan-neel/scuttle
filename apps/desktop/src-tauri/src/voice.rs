use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::http::{HeaderValue, Request, Response, header::CONTENT_TYPE};
use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, UriSchemeContext, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Wry,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::window_frame::Frame;

pub const HOTKEY_EVENT: &str = "scuttle://voice-hotkey";
pub const HUD_SCHEME: &str = "scuttle-hud";
const HUD_LABEL: &str = "voice-hud";
const HUD_HTML: &str = include_str!("../assets/voice-hud.html");
const HUD_SIZE: (f64, f64) = (320.0, 56.0);
const HUD_BOTTOM_MARGIN: f64 = 18.0;
const INSERTED_HIDE: Duration = Duration::from_millis(1_400);
const ERROR_HIDE: Duration = Duration::from_millis(2_500);
/// Same-phase updates (audio level, elapsed time) reach the HUD at most this often.
const HUD_FRAME: Duration = Duration::from_millis(33);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    #[default]
    Idle,
    Preparing,
    Recording,
    Transcribing,
    Inserted,
    Error,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HudState {
    pub phase: Phase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elapsed_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill_label: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ShortcutInput {
    pub enabled: bool,
    pub accelerator: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ShortcutResult {
    pub registered: bool,
    pub accelerator: Option<String>,
}

/// The web app speaks Electron accelerators; the global-hotkey parser wants `Enter` and `Super`.
pub fn to_hotkey(accelerator: &str) -> String {
    accelerator
        .split('+')
        .map(|token| match token.trim().to_ascii_lowercase().as_str() {
            "return" => "Enter",
            "meta" => "Super",
            _ => token.trim(),
        })
        .collect::<Vec<_>>()
        .join("+")
}

/// Top-left corner of the HUD in physical pixels: bottom-centre of the work area.
#[allow(clippy::cast_possible_truncation)]
pub fn hud_position(work_area: Frame, scale: f64) -> (i32, i32) {
    let width = HUD_SIZE.0 * scale;
    let height = (HUD_SIZE.1 + HUD_BOTTOM_MARGIN) * scale;
    let x = f64::from(work_area.x) + (f64::from(work_area.width) - width) / 2.0;
    let y = f64::from(work_area.y) + f64::from(work_area.height) - height;

    (x.round() as i32, y.round() as i32)
}

pub fn serve_hud(
    _context: UriSchemeContext<'_, Wry>,
    _request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let mut response = Response::new(HUD_HTML.as_bytes().to_vec());
    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );

    response
}

fn hud_url() -> WebviewUrl {
    let raw = if cfg!(windows) {
        format!("http://{HUD_SCHEME}.localhost/")
    } else {
        format!("{HUD_SCHEME}://localhost/")
    };

    raw.parse()
        .map_or(WebviewUrl::default(), WebviewUrl::CustomProtocol)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Delivery {
    Skip,
    Now,
    After(Duration),
}

/// Phase changes go out at once; a burst of same-phase updates is coalesced to one per frame.
pub fn delivery(previous: &HudState, next: &HudState, since_push: Option<Duration>) -> Delivery {
    if previous == next {
        return Delivery::Skip;
    }
    if previous.phase != next.phase {
        return Delivery::Now;
    }

    match since_push.and_then(|elapsed| HUD_FRAME.checked_sub(elapsed)) {
        Some(wait) if !wait.is_zero() => Delivery::After(wait),
        _ => Delivery::Now,
    }
}

#[derive(Default)]
struct Hud {
    state: HudState,
    visible: bool,
    loaded: bool,
    generation: u64,
    pushed_at: Option<Instant>,
    trailing: bool,
}

#[derive(Default)]
pub struct Voice {
    accelerator: Mutex<Option<String>>,
    hud: Mutex<Hud>,
    creating: AtomicBool,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn main_window_focused(app: &AppHandle) -> bool {
    app.get_webview_window("main").is_some_and(|window| {
        window.is_focused().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
    })
}

impl Voice {
    pub fn set_shortcut(&self, app: &AppHandle, input: &ShortcutInput) -> ShortcutResult {
        let shortcuts = app.global_shortcut();
        let mut active = locked(&self.accelerator);
        let wanted = input
            .accelerator
            .as_deref()
            .map(str::trim)
            .filter(|accelerator| input.enabled && !accelerator.is_empty());
        let Some(wanted) = wanted else {
            if let Some(previous) = active.take() {
                let _ = shortcuts.unregister(to_hotkey(&previous).as_str());
            }
            return ShortcutResult {
                registered: false,
                accelerator: None,
            };
        };

        let hotkey = to_hotkey(wanted);
        if active.as_deref() == Some(wanted) && shortcuts.is_registered(hotkey.as_str()) {
            return ShortcutResult {
                registered: true,
                accelerator: Some(wanted.to_owned()),
            };
        }
        if let Some(previous) = active.take() {
            let _ = shortcuts.unregister(to_hotkey(&previous).as_str());
        }

        let registered = shortcuts
            .on_shortcut(hotkey.as_str(), |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    let payload = json!({ "kind": "trigger", "focused": main_window_focused(app) });
                    let _ = app.emit(HOTKEY_EVENT, payload);
                }
            })
            .is_ok();
        if registered {
            *active = Some(wanted.to_owned());
        }

        ShortcutResult {
            registered,
            accelerator: Some(wanted.to_owned()),
        }
    }

    /// Never holds `hud` across a window call: building or evaluating in a webview while another
    /// thread waits on the lock deadlocks `WebView2`.
    pub fn set_hud(self: &Arc<Self>, app: &AppHandle, state: HudState) {
        let plan = {
            let mut hud = locked(&self.hud);
            let plan = delivery(&hud.state, &state, hud.pushed_at.map(|at| at.elapsed()));
            if plan != Delivery::Skip {
                hud.generation += 1;
                hud.state = state;
            }
            match plan {
                Delivery::After(_) if hud.trailing => Delivery::Skip,
                Delivery::After(_) => {
                    hud.trailing = true;
                    plan
                }
                _ => plan,
            }
        };

        match plan {
            Delivery::Skip => {}
            Delivery::Now => self.deliver(app),
            Delivery::After(wait) => {
                let (voice, app) = (Arc::clone(self), app.clone());
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(wait).await;
                    locked(&voice.hud).trailing = false;
                    voice.deliver(&app);
                });
            }
        }
    }

    fn deliver(self: &Arc<Self>, app: &AppHandle) {
        let (phase, generation) = {
            let mut hud = locked(&self.hud);
            hud.pushed_at = Some(Instant::now());
            (hud.state.phase, hud.generation)
        };
        let window = if phase == Phase::Idle {
            app.get_webview_window(HUD_LABEL)
        } else {
            self.ensure_window(app)
        };
        if let Some(window) = window {
            self.sync_window(window);
        }
        let delay = match phase {
            Phase::Inserted => INSERTED_HIDE,
            Phase::Error => ERROR_HIDE,
            _ => return,
        };
        let (voice, app) = (Arc::clone(self), app.clone());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(delay).await;
            let expired = {
                let mut hud = locked(&voice.hud);
                let expired = hud.generation == generation;
                if expired {
                    hud.state = HudState::default();
                }
                expired
            };
            if expired && let Some(window) = app.get_webview_window(HUD_LABEL) {
                voice.sync_window(window);
            }
        });
    }

    /// While one caller builds the HUD, others skip: the page-load hook pushes the latest state.
    fn ensure_window(self: &Arc<Self>, app: &AppHandle) -> Option<WebviewWindow> {
        if let Some(window) = app.get_webview_window(HUD_LABEL) {
            return Some(window);
        }
        if self.creating.swap(true, Ordering::SeqCst) {
            return None;
        }

        locked(&self.hud).loaded = false;
        let voice = Arc::clone(self);
        let built = WebviewWindowBuilder::new(app, HUD_LABEL, hud_url())
            .title("Scuttle Voice")
            .inner_size(HUD_SIZE.0, HUD_SIZE.1)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .visible(false)
            .on_page_load(move |window, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    locked(&voice.hud).loaded = true;
                    voice.sync_window(window);
                }
            })
            .build()
            .ok();
        self.creating.store(false, Ordering::SeqCst);

        built
    }

    // A cancellation can arrive while the webview is being built. Read the latest state
    // on the UI thread so an earlier show cannot run after a later hide.
    fn sync_window(self: &Arc<Self>, window: WebviewWindow) {
        let voice = Arc::clone(self);
        let _ = window.app_handle().clone().run_on_main_thread(move || {
            let (state, was_visible) = {
                let hud = locked(&voice.hud);
                if !hud.loaded {
                    return;
                }
                (hud.state.clone(), hud.visible)
            };
            if let Ok(payload) = serde_json::to_string(&state) {
                let _ = window.eval(format!("window.__updateVoiceHud?.({payload});"));
            }
            if state.phase == Phase::Idle {
                let _ = window.hide();
                locked(&voice.hud).visible = false;
            } else if !was_visible {
                Self::position(&window);
                let shown = window.show().is_ok();
                locked(&voice.hud).visible = shown;
            }
        });
    }

    fn position(window: &WebviewWindow) {
        if let Ok(Some(monitor)) = window.primary_monitor() {
            let area = monitor.work_area();
            let frame = Frame {
                x: area.position.x,
                y: area.position.y,
                width: area.size.width,
                height: area.size.height,
            };
            let (x, y) = hud_position(frame, monitor.scale_factor());
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
        let _ = window.set_always_on_top(true);
    }

    pub fn dispose(app: &AppHandle) {
        let _ = app.global_shortcut().unregister_all();
        if let Some(window) = app.get_webview_window(HUD_LABEL) {
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_electron_accelerators_to_hotkey_names() {
        assert_eq!(
            to_hotkey("CommandOrControl+Shift+Space"),
            "CommandOrControl+Shift+Space"
        );
        assert_eq!(to_hotkey("Control+Alt+Return"), "Control+Alt+Enter");
        assert_eq!(to_hotkey("Meta+K"), "Super+K");
    }

    #[test]
    fn every_converted_accelerator_parses() {
        for accelerator in [
            "CommandOrControl+Shift+Space",
            "Control+Alt+Return",
            "Alt+F9",
            "Shift+Up",
        ] {
            let parsed: Result<tauri_plugin_global_shortcut::Shortcut, _> =
                to_hotkey(accelerator).parse();
            assert!(parsed.is_ok(), "{accelerator}");
        }
    }

    #[test]
    fn places_the_hud_bottom_centre_with_a_margin() {
        let area = Frame {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
        };

        assert_eq!(hud_position(area, 1.0), (800, 966));
        assert_eq!(hud_position(Frame { x: 100, ..area }, 2.0), (740, 892));
    }

    #[test]
    fn parses_hud_state_from_the_renderer() {
        let state: HudState = serde_json::from_value(
            json!({ "phase": "recording", "level": 0.4, "elapsedMs": 1200 }),
        )
        .unwrap_or_default();

        assert_eq!(state.phase, Phase::Recording);
        assert_eq!(state.elapsed_ms, Some(1200.0));
        assert!(serde_json::from_value::<HudState>(json!({ "phase": "shouting" })).is_err());
    }

    fn recording(level: f64) -> HudState {
        HudState {
            phase: Phase::Recording,
            level: Some(level),
            ..HudState::default()
        }
    }

    #[test]
    fn skips_a_hud_state_identical_to_the_last_one() {
        let state = recording(0.4);

        assert_eq!(delivery(&state, &state, None), Delivery::Skip);
    }

    #[test]
    fn delivers_phase_changes_at_once_even_inside_a_frame() {
        let next = HudState {
            phase: Phase::Transcribing,
            ..HudState::default()
        };

        assert_eq!(
            delivery(&recording(0.4), &next, Some(Duration::ZERO)),
            Delivery::Now
        );
    }

    #[test]
    fn coalesces_same_phase_level_updates_to_one_per_frame() {
        let (previous, next) = (recording(0.4), recording(0.5));

        assert_eq!(
            delivery(&previous, &next, Some(Duration::from_millis(13))),
            Delivery::After(Duration::from_millis(20))
        );
        assert_eq!(delivery(&previous, &next, Some(HUD_FRAME)), Delivery::Now);
        assert_eq!(delivery(&previous, &next, None), Delivery::Now);
    }
}
