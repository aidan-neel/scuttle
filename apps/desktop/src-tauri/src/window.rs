use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Url, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, Window,
};
use tauri_plugin_opener::OpenerExt;

use crate::bridge::{BuildFlavor, NAVIGATE_EVENT};
use crate::graphics::{self, GraphicsPolicy};
use crate::shell::Shell;
use crate::window_frame::{Display, Frame, Insets, MIN_SIZE, Placement, maximized_insets};

pub const MAIN_LABEL: &str = "main";
const BACKGROUND: Color = Color(14, 15, 18, 255);
pub const DEFAULT_ZOOM: f64 = 1.05;
const ZOOM_RANGE: (f64, f64) = (0.8, 1.5);
const ZOOM_STEP: f64 = 0.1;
/// The boot page's origin on Windows and Android; `tauri://localhost` elsewhere.
const BOOT_ORIGINS: [&str; 2] = ["http://tauri.localhost", "https://tauri.localhost"];
const IN_APP_SCHEMES: [&str; 5] = ["tauri", "asset", "about", "blob", "data"];
/// Where the close button's centre lands, in window points: x matches `MAC_TRAFFIC_LIGHTS.centerX`,
/// and y is the web's 31px top-row midline (`MAC_TRAFFIC_LIGHTS.centerY`) scaled by the webview zoom.
#[cfg(any(target_os = "macos", test))]
const TRAFFIC_LIGHT_CENTER: (f64, f64) = (28.0, 31.0 * DEFAULT_ZOOM);
/// The native close button on macOS 26: 14×14 points, sitting 9 points above the titlebar's bottom.
#[cfg(any(target_os = "macos", test))]
const TRAFFIC_LIGHT_SIZE: f64 = 14.0;
#[cfg(any(target_os = "macos", test))]
const TRAFFIC_LIGHT_BOTTOM_GAP: f64 = 9.0;
/// tao grows the titlebar to `button height + y` but keeps the button's bottom gap, so the button
/// centre lands at `y + size / 2 - gap` from the top, not at `y + size / 2`.
#[cfg(any(target_os = "macos", test))]
const TRAFFIC_LIGHTS: (f64, f64) = (
    TRAFFIC_LIGHT_CENTER.0 - TRAFFIC_LIGHT_SIZE / 2.0,
    TRAFFIC_LIGHT_CENTER.1 - TRAFFIC_LIGHT_SIZE / 2.0 + TRAFFIC_LIGHT_BOTTOM_GAP,
);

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

/// Opens a folder in the system file manager. Only existing absolute directories qualify, so a page
/// cannot hand the opener a file or program to launch.
pub fn open_folder(app: &AppHandle, path: &str) -> Result<(), String> {
    let folder = std::path::Path::new(path);
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(format!("{path} is not a folder on this computer."));
    }

    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|error| format!("Could not open {path}: {error}"))
}

/// `ShellExecuteExW` can block for seconds, so it never runs inside a `WebView2` callback.
fn open_in_browser_detached(app: &AppHandle, url: &Url) {
    let (app, url) = (app.clone(), url.to_string());
    tauri::async_runtime::spawn_blocking(move || {
        let _ = open_in_browser(&app, &url);
    });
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

pub(crate) fn current_frame(window: &Window) -> Option<Frame> {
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

    fn store(&self, update: impl FnOnce(f64) -> f64) -> f64 {
        let mut current = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let previous = *current;
        *current = update(previous);

        previous
    }

    /// Stores the new factor before calling `set_zoom`, which re-enters the event loop, so the
    /// lock is never held across it.
    pub fn step(&self, window: &WebviewWindow, step: ZoomStep) -> tauri::Result<f64> {
        let previous = self.store(|current| next_zoom(current, step));
        let next = next_zoom(previous, step);
        if (next - previous).abs() < f64::EPSILON {
            return Ok(next);
        }

        if let Err(error) = window.set_zoom(next) {
            self.store(|current| {
                if (current - next).abs() < f64::EPSILON {
                    previous
                } else {
                    current
                }
            });
            return Err(error);
        }

        Ok(next)
    }
}

pub struct MainWindow {
    pub url: WebviewUrl,
    pub init_script: String,
    pub placement: Placement,
    pub flavor: BuildFlavor,
    pub graphics: GraphicsPolicy,
}

fn background_color(flavor: BuildFlavor) -> Color {
    match flavor {
        BuildFlavor::Stable => BACKGROUND,
        BuildFlavor::Dev => Color(40, 114, 236, 255),
        BuildFlavor::DevServer => Color(236, 139, 40, 255),
    }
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
        .background_color(background_color(spec.flavor))
        .initialization_script(spec.init_script)
        .on_page_load(|webview, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            let zoom = webview.try_state::<Shell>().map(|shell| shell.zoom.get());
            let _ = webview.set_zoom(zoom.unwrap_or(DEFAULT_ZOOM));
        })
        .on_navigation(move |url| match live_destination(&nav_app, url) {
            Destination::InApp => true,
            Destination::External => {
                open_in_browser_detached(&nav_app, url);
                false
            }
            Destination::Blocked => false,
        })
        .on_new_window(move |url, _features| {
            match live_destination(&popup_app, &url) {
                Destination::InApp => {
                    let _ = popup_app.emit(NAVIGATE_EVENT, router_href(&url));
                }
                Destination::External => open_in_browser_detached(&popup_app, &url),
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
    graphics::apply_to_webview(&window, spec.graphics);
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
    fn centres_the_traffic_lights_on_the_zoomed_web_top_row() {
        let titlebar_height = TRAFFIC_LIGHT_SIZE + TRAFFIC_LIGHTS.1;
        let close_top = titlebar_height - TRAFFIC_LIGHT_BOTTOM_GAP - TRAFFIC_LIGHT_SIZE;
        let close_center_y = close_top + TRAFFIC_LIGHT_SIZE / 2.0;
        assert!((close_center_y - 31.0 * DEFAULT_ZOOM).abs() < 1e-9);
        assert!((TRAFFIC_LIGHTS.0 + TRAFFIC_LIGHT_SIZE / 2.0 - 28.0).abs() < 1e-9);
    }

    #[test]
    fn paints_the_initial_window_per_build_flavor() {
        assert_eq!(
            background_color(BuildFlavor::Stable),
            Color(14, 15, 18, 255)
        );
        assert_eq!(background_color(BuildFlavor::Dev), Color(40, 114, 236, 255));
        assert_eq!(
            background_color(BuildFlavor::DevServer),
            Color(236, 139, 40, 255)
        );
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
