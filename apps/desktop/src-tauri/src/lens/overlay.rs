use tauri::http::{HeaderValue, Request, Response, StatusCode, header::CONTENT_TYPE};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Manager, UriSchemeContext, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};

use super::{LENS_LABEL, send_session, window_error};
use crate::shell::Shell;

pub const OVERLAY_SCHEME: &str = "scuttle-lens";

pub fn serve_overlay(
    _context: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let (parts, _) = request.into_parts();
    asset(parts.uri.path())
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
        _ => {
            let mut response = Response::default();
            *response.status_mut() = StatusCode::NOT_FOUND;
            return response;
        }
    };

    let mut response = Response::new(body.as_bytes().to_vec());
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static(mime));

    response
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
            .transparent(true)
            .background_color(tauri::window::Color(0, 0, 0, 0))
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
}
