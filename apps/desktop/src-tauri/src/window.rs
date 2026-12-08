use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::webview::NewWindowResponse;
use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Url, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, Window,
};
use tauri_plugin_opener::OpenerExt;

use crate::bridge::{NAVIGATE_EVENT, WINDOW_STATE_EVENT};
use crate::shell::Shell;
use crate::window_frame::{
    Display, Frame, Insets, MIN_SIZE, Observed, Placement, maximized_insets, track, write_placement,
};

pub const MAIN_LABEL: &str = "main";
const BACKGROUND: Color = Color(14, 15, 18, 255);
const SETTLE_DELAY: Duration = Duration::from_millis(250);
pub const DEFAULT_ZOOM: f64 = 1.05;
const ZOOM_RANGE: (f64, f64) = (0.8, 1.5);
const ZOOM_STEP: f64 = 0.1;
/// The boot page's origin on Windows and Android; `tauri://localhost` elsewhere.
const BOOT_ORIGINS: [&str; 2] = ["http://tauri.localhost", "https://tauri.localhost"];
const IN_APP_SCHEMES: [&str; 5] = ["tauri", "asset", "about", "blob", "data"];
/// `MAC_TRAFFIC_LIGHTS` centres the close button at (28, 31); AppKit's button is 14×16.
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHTS: (f64, f64) = (28.0 - 7.0, 31.0 - 8.0);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct WindowState {
    pub maximized: bool,
    pub insets: Insets,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Destination {
    InApp,
    External,
    Blocked,
}

/// The boot page and the live app origins stay in the window. Every other web link, including
/// other loopback servers, opens in the browser; anything else is refused.
pub fn classify(url: &Url, app_origins: &[String]) -> Destination {
    let scheme = url.scheme();
    if IN_APP_SCHEMES.contains(&scheme) {
        return Destination::InApp;
    }

    match scheme {
        "http" | "https" => {
            let origin = url.origin().ascii_serialization();
            if BOOT_ORIGINS.contains(&origin.as_str()) || app_origins.contains(&origin) {
                Destination::InApp
            } else {
                Destination::External
            }
        }
        "mailto" => Destination::External,
        _ => Destination::Blocked,
    }
}

pub fn router_href(url: &Url) -> String {
    let query = url.query().map(|q| format!("?{q}")).unwrap_or_default();
    let fragment = url.fragment().map(|f| format!("#{f}")).unwrap_or_default();

    format!("{}{query}{fragment}", url.path())
}

pub fn open_in_browser(app: &AppHandle, url: &str) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| format!("Could not open {url}: {error}"))
}

fn rect(position: PhysicalPosition<i32>, size: PhysicalSize<u32>) -> Frame {
    Frame {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    }
}

fn to_display(monitor: &Monitor, primary: Option<PhysicalPosition<i32>>) -> Display {
    let area = monitor.work_area();

    Display {
        work_area: rect(area.position, area.size),
        bounds: rect(*monitor.position(), *monitor.size()),
        is_primary: primary == Some(*monitor.position()),
        scale: monitor.scale_factor(),
    }
}

pub fn displays(app: &AppHandle) -> Vec<Display> {
    let primary = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| *monitor.position());

    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|monitor| to_display(monitor, primary))
        .collect()
}

fn current_frame(window: &Window) -> Option<Frame> {
    Some(rect(
        window.outer_position().ok()?,
        window.inner_size().ok()?,
    ))
}

pub fn window_state(window: &Window) -> WindowState {
    let maximized = window.is_maximized().unwrap_or(false);
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    if !cfg!(windows) || !maximized || fullscreen {
        return WindowState {
            maximized,
            insets: Insets::default(),
        };
    }

    let monitor = window.current_monitor().ok().flatten();
    let insets = match (current_frame(window), monitor) {
        (Some(frame), Some(monitor)) => maximized_insets(frame, &to_display(&monitor, None))
            .to_logical(window.scale_factor().unwrap_or(1.0)),
        _ => Insets::default(),
    };

    WindowState { maximized, insets }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ZoomStep {
    In,
    Out,
    Reset,
}

pub fn next_zoom(current: f64, step: ZoomStep) -> f64 {
    let target = match step {
        ZoomStep::In => current + ZOOM_STEP,
        ZoomStep::Out => current - ZOOM_STEP,
        ZoomStep::Reset => DEFAULT_ZOOM,
    };

    (target.clamp(ZOOM_RANGE.0, ZOOM_RANGE.1) * 100.0).round() / 100.0
}

/// The main webview's zoom factor. Webviews have no zoom getter, so the shell keeps it.
pub struct Zoom(Mutex<f64>);

impl Default for Zoom {
    fn default() -> Self {
        Self(Mutex::new(DEFAULT_ZOOM))
    }
}

impl Zoom {
    pub fn get(&self) -> f64 {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn step(&self, window: &WebviewWindow, step: ZoomStep) -> tauri::Result<f64> {
        let mut current = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let next = next_zoom(*current, step);
        window.set_zoom(next)?;
        *current = next;

        Ok(next)
    }
}

/// Remembers the last normal frame and maximized flag. A burst of move or resize events is
/// sampled once when it starts and once after it settles, then saved, so each OS tick during a
/// drag costs one atomic increment instead of window queries and a spawned task.
pub struct FrameTracker {
    dir: PathBuf,
    placement: Mutex<Placement>,
    last_state: Mutex<Option<WindowState>>,
    generation: AtomicU64,
    settling: AtomicBool,
}

impl FrameTracker {
    pub fn new(dir: PathBuf, initial: Placement) -> Arc<Self> {
        Arc::new(Self {
            dir,
            placement: Mutex::new(initial),
            last_state: Mutex::new(None),
            generation: AtomicU64::new(0),
            settling: AtomicBool::new(false),
        })
    }

    pub fn observe(self: &Arc<Self>, window: &Window) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if self.settling.swap(true, Ordering::SeqCst) {
            return;
        }

        self.sample(window);
        let (tracker, window) = (Arc::clone(self), window.clone());
        tauri::async_runtime::spawn(async move { tracker.settle(&window).await });
    }

    async fn settle(&self, window: &Window) {
        let mut seen = self.generation.load(Ordering::SeqCst);
        loop {
            tokio::time::sleep(SETTLE_DELAY).await;
            let latest = self.generation.load(Ordering::SeqCst);
            if latest == seen {
                break;
            }
            seen = latest;
        }

        self.settling.store(false, Ordering::SeqCst);
        self.sample(window);
        self.flush();
    }

    fn sample(&self, window: &Window) {
        let state = window_state(window);
        let changed = self
            .last_state
            .lock()
            .map(|mut last| last.replace(state) != Some(state))
            .unwrap_or(true);
        if changed {
            let _ = window.emit(WINDOW_STATE_EVENT, state);
        }

        let Some(frame) = current_frame(window) else {
            return;
        };
        let observed = Observed {
            minimized: window.is_minimized().unwrap_or(false),
            fullscreen: window.is_fullscreen().unwrap_or(false),
            maximized: state.maximized,
            frame,
        };
        if let Ok(mut placement) = self.placement.lock() {
            *placement = track(*placement, observed);
        }
    }

    pub fn flush(&self) {
        let placement = *self
            .placement
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let _ = write_placement(&self.dir, placement);
    }
}

pub struct MainWindow {
    pub url: WebviewUrl,
    pub init_script: String,
    pub placement: Placement,
}

/// Read on every navigation, so a backend restart or switch moves the trusted origin with it.
fn live_destination(app: &AppHandle, url: &Url) -> Destination {
    let origins = app
        .try_state::<Shell>()
        .map(|shell| shell.app_origins())
        .unwrap_or_default();

    classify(url, &origins)
}

pub fn create_main(app: &AppHandle, spec: MainWindow) -> tauri::Result<WebviewWindow> {
    let (nav_app, popup_app) = (app.clone(), app.clone());
    let builder = WebviewWindowBuilder::new(app, MAIN_LABEL, spec.url)
        .title("Scuttle")
        .inner_size(1280.0, 820.0)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .visible(false)
        .background_color(BACKGROUND)
        .initialization_script(spec.init_script)
        .on_page_load(|webview, _payload| {
            let zoom = webview.try_state::<Shell>().map(|shell| shell.zoom.get());
            let _ = webview.set_zoom(zoom.unwrap_or(DEFAULT_ZOOM));
        })
        .on_navigation(move |url| match live_destination(&nav_app, url) {
            Destination::InApp => true,
            Destination::External => {
                let _ = open_in_browser(&nav_app, url.as_str());
                false
            }
            Destination::Blocked => false,
        })
        .on_new_window(move |url, _features| {
            match live_destination(&popup_app, &url) {
                Destination::InApp => {
                    let _ = popup_app.emit(NAVIGATE_EVENT, router_href(&url));
                }
                Destination::External => {
                    let _ = open_in_browser(&popup_app, url.as_str());
                }
                Destination::Blocked => {}
            }
            NewWindowResponse::Deny
        });

    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(
            TRAFFIC_LIGHTS.0,
            TRAFFIC_LIGHTS.1,
        ));
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);

    let window = builder.build()?;
    let _ = window.set_zoom(DEFAULT_ZOOM);
    let frame = spec.placement.frame;
    window.set_size(PhysicalSize::new(frame.width, frame.height))?;
    window.set_position(PhysicalPosition::new(frame.x, frame.y))?;
    if spec.placement.maximized {
        window.maximize()?;
    }
    window.show()?;
    window.set_focus()?;

    Ok(window)
}

pub fn focus_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn navigate_main(app: &AppHandle, url: &str) {
    let window = app.get_webview_window(MAIN_LABEL);
    if let (Some(window), Ok(url)) = (window, Url::parse(url)) {
        let _ = window.navigate(url);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(raw: &str) -> Url {
        Url::parse(raw).unwrap_or_else(|error| panic!("{raw} is not a URL: {error}"))
    }

    #[test]
    fn keeps_the_boot_page_and_the_live_server_in_the_window() {
        let origins = ["http://127.0.0.1:4312".to_owned()];
        for url in [
            "http://127.0.0.1:4312/settings",
            "http://tauri.localhost/index.html",
            "tauri://localhost/index.html",
            "about:blank",
        ] {
            assert_eq!(classify(&parse(url), &origins), Destination::InApp, "{url}");
        }
    }

    #[test]
    fn sends_other_loopback_servers_to_the_browser() {
        let origins = ["http://127.0.0.1:4312".to_owned()];
        for url in [
            "http://localhost:3000/",
            "http://127.0.0.1:3000/",
            "http://localhost:4312/",
            "http://[::1]:4312/",
        ] {
            assert_eq!(
                classify(&parse(url), &origins),
                Destination::External,
                "{url}"
            );
        }
    }

    #[test]
    fn sends_other_web_links_to_the_browser() {
        assert_eq!(
            classify(&parse("https://github.com/x"), &[]),
            Destination::External
        );
        assert_eq!(classify(&parse("mailto:a@b.c"), &[]), Destination::External);
    }

    #[test]
    fn trusts_a_configured_external_server_origin_only() {
        let origins = ["https://scuttle.example:8443".to_owned()];

        assert_eq!(
            classify(&parse("https://scuttle.example:8443/a"), &origins),
            Destination::InApp
        );
        assert_eq!(
            classify(&parse("https://scuttle.example/a"), &origins),
            Destination::External
        );
    }

    #[test]
    fn blocks_unknown_schemes() {
        assert_eq!(
            classify(&parse("file:///etc/passwd"), &[]),
            Destination::Blocked
        );
        assert_eq!(
            classify(&parse("javascript:alert(1)"), &[]),
            Destination::Blocked
        );
    }

    #[test]
    fn steps_zoom_around_the_default_and_clamps_it() {
        assert!((next_zoom(DEFAULT_ZOOM, ZoomStep::In) - 1.15).abs() < f64::EPSILON);
        assert!((next_zoom(DEFAULT_ZOOM, ZoomStep::Out) - 0.95).abs() < f64::EPSILON);
        assert!((next_zoom(1.45, ZoomStep::Reset) - DEFAULT_ZOOM).abs() < f64::EPSILON);
        assert!((next_zoom(1.45, ZoomStep::In) - 1.5).abs() < f64::EPSILON);
        assert!((next_zoom(0.85, ZoomStep::Out) - 0.8).abs() < f64::EPSILON);
    }

    #[test]
    fn builds_router_hrefs_from_in_app_urls() {
        assert_eq!(
            router_href(&parse("http://127.0.0.1:4312/t/1?x=2#h")),
            "/t/1?x=2#h"
        );
        assert_eq!(router_href(&parse("http://127.0.0.1:4312/")), "/");
    }
}
