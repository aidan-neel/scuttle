use std::collections::BTreeSet;
use std::sync::{Mutex, PoisonError};

use serde::Deserialize;
use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, Url};

use crate::lens::LENS_LABEL;
use crate::window::MAIN_LABEL;

const MAIN_CAPABILITY: &str = include_str!("../capabilities/default.json");
const LENS_CAPABILITY: &str = include_str!("../capabilities/lens.json");

#[derive(Deserialize)]
struct WindowPermissions {
    permissions: Vec<String>,
}

/// Tauri cannot revoke a grant, so each window also checks the live origin on navigation.
#[derive(Default)]
pub struct IpcGrants {
    granted: Mutex<BTreeSet<String>>,
}

impl IpcGrants {
    pub fn allow(&self, app: &AppHandle, url: &str) -> Result<(), String> {
        let origin = origin_of(url).ok_or_else(|| format!("{url} has no web origin to trust."))?;
        let granted = || self.granted.lock().unwrap_or_else(PoisonError::into_inner);
        if granted().contains(&origin) {
            return Ok(());
        }

        for (label, source) in [(MAIN_LABEL, MAIN_CAPABILITY), (LENS_LABEL, LENS_CAPABILITY)] {
            app.add_capability(server_capability(&origin, label, source)?)
                .map_err(|error| format!("Could not grant {label} access on {origin}: {error}"))?;
        }

        granted().insert(origin);

        Ok(())
    }
}

/// `scheme://host:port` for web URLs; `None` for opaque origins such as `tauri://localhost`.
pub fn origin_of(url: &str) -> Option<String> {
    let origin = Url::parse(url).ok()?.origin();

    origin.is_tuple().then(|| origin.ascii_serialization())
}

fn server_capability(origin: &str, label: &str, source: &str) -> Result<CapabilityBuilder, String> {
    let grant: WindowPermissions = serde_json::from_str(source)
        .map_err(|error| format!("Invalid {label} capability: {error}"))?;
    let slug: String = origin
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let base = CapabilityBuilder::new(format!("{label}-window-server-{slug}"))
        .remote(format!("{origin}/*"))
        .local(false)
        .window(label);

    Ok(grant
        .permissions
        .into_iter()
        .fold(base, CapabilityBuilder::permission))
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use tauri::ipc::RuntimeCapability;
    use tauri::utils::acl::capability::CapabilityFile;
    use tauri::utils::url::UrlPattern;

    use super::*;

    #[test]
    fn reads_web_origins_and_skips_opaque_ones() {
        assert_eq!(
            origin_of("http://127.0.0.1:4312/threads?x=1").as_deref(),
            Some("http://127.0.0.1:4312")
        );
        assert_eq!(origin_of("tauri://localhost/index.html"), None);
        assert_eq!(origin_of("not a url"), None);
    }

    #[test]
    fn grants_only_lens_permissions_on_the_same_exact_origin() -> Result<(), String> {
        let origin = "http://127.0.0.1:4312";
        let CapabilityFile::Capability(grant) =
            server_capability(origin, LENS_LABEL, LENS_CAPABILITY)?.build()
        else {
            return Err("expected one Lens capability".into());
        };

        assert_eq!(grant.identifier, "lens-window-server-http---127-0-0-1-4312");
        assert_eq!(grant.windows, ["lens"]);
        assert!(!grant.local);
        assert_eq!(
            grant.remote.map(|remote| remote.urls),
            Some(vec![format!("{origin}/*")])
        );
        assert_eq!(
            serde_json::to_value(grant.permissions).map_err(|e| e.to_string())?,
            serde_json::json!([
                "core:event:allow-listen",
                "core:event:allow-unlisten",
                "allow-get-lens-session",
                "allow-submit-lens-capture",
                "allow-cancel-lens-capture"
            ])
        );

        Ok(())
    }

    #[test]
    fn grants_the_main_window_commands_to_one_exact_origin() -> Result<(), String> {
        let CapabilityFile::Capability(capability) =
            server_capability("http://127.0.0.1:4312", MAIN_LABEL, MAIN_CAPABILITY)?.build()
        else {
            return Err("expected a single capability".into());
        };
        let urls = capability
            .remote
            .map(|remote| remote.urls)
            .unwrap_or_default();
        let pattern = UrlPattern::from_str(&urls.concat()).map_err(|e| e.to_string())?;
        let matches = |raw: &str| Url::parse(raw).is_ok_and(|url| pattern.test(&url));

        assert_eq!(urls, ["http://127.0.0.1:4312/*"]);
        assert!(!capability.local);
        assert_eq!(capability.windows, [MAIN_LABEL]);
        assert!(capability.permissions.len() > 10);
        assert!(matches("http://127.0.0.1:4312/"));
        assert!(matches("http://127.0.0.1:4312/settings?tab=1#x"));
        assert!(!matches("http://127.0.0.1:3000/"));
        assert!(!matches("http://localhost:4312/"));
        Ok(())
    }
}
