use tauri::http::{
    HeaderValue, Request, Response, StatusCode,
    header::{CACHE_CONTROL, CONTENT_TYPE},
};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, UriSchemeContext,
    Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};

use super::{LENS_LABEL, Lens, LensCaptureSession, SESSION_EVENT, locked};
use crate::shell::Shell;
use crate::window_frame::Frame;

pub const OVERLAY_SCHEME: &str = "scuttle-lens";

#[expect(
    clippy::needless_pass_by_value,
    reason = "Tauri passes the protocol context by value"
)]
pub fn serve_overlay(
    context: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let (parts, _) = request.into_parts();
    let path = parts.uri.path();
    if path.starts_with("/capture/") && context.webview_label() == LENS_LABEL {
        let shell = context.app_handle().state::<Shell>();
        return capture_response(&shell.lens, path);
    }

    asset(path)
}

fn capture_response(lens: &Lens, path: &str) -> Response<Vec<u8>> {
    let session = locked(&lens.session);
    let Some(active) = session.as_ref().filter(|s| s.capture.image_url == path) else {
        return missing();
    };

    let mut response = Response::new(active.png.clone());
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static("image/png"));
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));

    response
}

fn missing() -> Response<Vec<u8>> {
    let mut response = Response::default();
    *response.status_mut() = StatusCode::NOT_FOUND;

    response
}

fn asset(path: &str) -> Response<Vec<u8>> {
    let (mime, body) = match path {
        "/" => (
            "text/html; charset=utf-8",
            include_str!("../../assets/lens-overlay.html"),
        ),
        "/overlay.css" => (
            "text/css; charset=utf-8",
            include_str!("../../assets/lens-overlay.css"),
        ),
        "/overlay.js" => (
            "text/javascript; charset=utf-8",
            include_str!("../../assets/lens-overlay.js"),
        ),
        "/export.js" => (
            "text/javascript; charset=utf-8",
            include_str!("../../assets/lens-overlay-export.js"),
        ),
        _ => return missing(),
    };

    let mut response = Response::new(body.as_bytes().to_vec());
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static(mime));

    response
}

pub(super) fn window_error(error: impl std::fmt::Display) -> String {
    format!("Could not update the Lens overlay: {error}")
}

pub(super) fn send_session(
    window: &WebviewWindow,
    session: Option<&LensCaptureSession>,
) -> tauri::Result<()> {
    window.emit_to(
        EventTarget::webview_window(LENS_LABEL),
        SESSION_EVENT,
        session,
    )
}

pub(super) fn overlay_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(LENS_LABEL)
        .ok_or_else(|| "Lens closed. Capture the window again.".into())
}

pub(super) fn place(window: &WebviewWindow, bounds: Frame) -> Result<(), String> {
    let apply = || {
        window
            .set_position(PhysicalPosition::new(bounds.x, bounds.y))
            .map_err(window_error)?;
        window
            .set_size(PhysicalSize::new(bounds.width, bounds.height))
            .map_err(window_error)
    };

    let scale = window.scale_factor().map_err(window_error)?;
    apply()?;
    if (window.scale_factor().map_err(window_error)? - scale).abs() > f64::EPSILON {
        apply()?;
    }

    Ok(())
}

fn overlay_url() -> Result<Url, String> {
    let raw = if cfg!(windows) {
        format!("http://{OVERLAY_SCHEME}.localhost/")
    } else {
        format!("{OVERLAY_SCHEME}://localhost/")
    };

    Url::parse(&raw).map_err(window_error)
}

pub(super) fn create(app: &AppHandle) -> Result<WebviewWindow, String> {
    let url = overlay_url()?;
    let builder =
        WebviewWindowBuilder::new(app, LENS_LABEL, WebviewUrl::CustomProtocol(url.clone()))
            .title("Scuttle Lens")
            .decorations(false)
            .background_color(tauri::window::Color(12, 12, 14, 255))
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            .visible(false)
            .focused(false);

    builder
        .initialization_script(include_str!("../lens_bridge.js"))
        .on_navigation(move |target| target == &url)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_page_load(|window, page| {
            if page.event() == PageLoadEvent::Finished
                && let Some(session) = window.state::<Shell>().lens.session()
            {
                let _ = send_session(&window, Some(&session));
            }
        })
        .build()
        .map_err(window_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlay_loads_only_embedded_assets_without_a_server() -> Result<(), String> {
        let root = if cfg!(windows) {
            "http://scuttle-lens.localhost/"
        } else {
            "scuttle-lens://localhost/"
        };
        assert_eq!(overlay_url()?.as_str(), root);

        for (path, mime) in [
            ("/", "text/html"),
            ("/overlay.css", "text/css"),
            ("/overlay.js", "text/javascript"),
            ("/export.js", "text/javascript"),
        ] {
            let response = asset(path);
            assert_eq!(
                response.headers()[CONTENT_TYPE],
                format!("{mime}; charset=utf-8")
            );
            assert!(!response.body().is_empty());
        }
        assert_eq!(asset("/lens").status(), StatusCode::NOT_FOUND);

        Ok(())
    }

    #[test]
    fn only_the_active_capture_can_reveal_once_and_submit_to_its_original_target()
    -> Result<(), String> {
        use crate::lens::{ActiveSession, LensSubmitPayload};
        use crate::lens_capture::{LensCrop, LensMonitorBounds, LensWindowBounds};
        use serde_json::json;

        let lens = Lens::default();
        let mut payload: LensSubmitPayload = serde_json::from_value(json!({
            "sessionId": "old", "imageBase64": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
            "mimeType": "image/png", "appName": "", "windowTitle": "",
            "boxes": [], "prompt": "test", "targetThreadId": "wrong"
        }))
        .map_err(|e| e.to_string())?;
        let bounds = LensWindowBounds {
            x: 0,
            y: 0,
            width: 1,
            height: 1,
        };
        let mut capture = LensCaptureSession {
            session_id: "new".into(),
            captured_at: "2026-12-16T00:00:00Z".into(),
            app_name: "Editor".into(),
            window_title: "File".into(),
            pid: 42,
            image_base64: "",
            image_url: "/capture/new.png".into(),
            crop: LensCrop::FULL,
            crop_width: 1,
            crop_height: 1,
            image_width: 1,
            image_height: 1,
            window_bounds: bounds,
            monitor_bounds: LensMonitorBounds {
                bounds,
                scale_factor: 1.0,
            },
            target_thread_id: Some("original".into()),
            target_thread_title: Some("🦀".repeat(1000)),
        };
        capture.fit_event()?;
        *locked(&lens.session) = Some(ActiveSession {
            capture,
            png: vec![1, 2, 3],
            revealed: false,
        });

        let image = capture_response(&lens, "/capture/new.png");
        assert_eq!(image.body(), &[1, 2, 3]);
        assert_eq!(image.headers()[CONTENT_TYPE], "image/png");
        assert_eq!(image.headers()[CACHE_CONTROL], "no-store");
        assert_eq!(
            capture_response(&lens, "/capture/old.png").status(),
            StatusCode::NOT_FOUND
        );
        assert!(
            serde_json::to_vec(&lens.session())
                .map_err(|e| e.to_string())?
                .len()
                < 1024
        );

        assert!(!lens.pending_reveal("old"));
        assert!(lens.pending_reveal("new"));
        assert!(lens.prepare_submit(&mut payload).is_err());
        payload.session_id = "new".into();
        lens.prepare_submit(&mut payload)?;
        assert_eq!(payload.target_thread_id.as_deref(), Some("original"));
        assert_eq!(payload.window_title, "File");
        assert_eq!(payload.app_name, "Editor");
        payload.image_base64 = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAAD".into();
        lens.prepare_submit(&mut payload)?;
        payload.image_base64 = "iVBORw0KGgoAAAANSUhEUgAABQAAAAMg".into();
        assert!(lens.prepare_submit(&mut payload).is_err());

        locked(&lens.session)
            .as_mut()
            .ok_or("missing capture")?
            .revealed = true;
        assert!(!lens.pending_reveal("new"));
        *locked(&lens.session) = None;
        assert_eq!(
            capture_response(&lens, "/capture/new.png").status(),
            StatusCode::NOT_FOUND
        );
        assert!(!lens.pending_reveal("new"));

        Ok(())
    }
}
