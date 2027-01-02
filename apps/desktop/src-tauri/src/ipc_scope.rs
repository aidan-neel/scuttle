use std::collections::BTreeSet;
use std::sync::{Mutex, PoisonError};

use serde::Deserialize;
use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, Url};

use crate::window::MAIN_LABEL;

const MAIN_CAPABILITY: &str = include_str!("../capabilities/default.json");

#[derive(Deserialize)]
struct WindowPermissions {
    permissions: Vec<String>,
}

/// Tauri cannot revoke a grant, so the main window also checks the live origin on navigation.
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

        app.add_capability(server_capability(&origin)?)
            .map_err(|error| format!("Could not grant {MAIN_LABEL} access on {origin}: {error}"))?;
        granted().insert(origin);

        Ok(())
    }
}

/// `scheme://host:port` for web URLs; `None` for opaque origins such as `tauri://localhost`.
pub fn origin_of(url: &str) -> Option<String> {
    let origin = Url::parse(url).ok()?.origin();

    origin.is_tuple().then(|| origin.ascii_serialization())
}

fn server_capability(origin: &str) -> Result<CapabilityBuilder, String> {
    let grant: WindowPermissions = serde_json::from_str(MAIN_CAPABILITY)
        .map_err(|error| format!("Invalid {MAIN_LABEL} capability: {error}"))?;
    let slug: String = origin
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let base = CapabilityBuilder::new(format!("{MAIN_LABEL}-window-server-{slug}"))
        .remote(format!("{origin}/*"))
        .local(false)
        .window(MAIN_LABEL);

    Ok(grant
        .permissions
        .into_iter()
        // Only the bundled boot page may request the sign-in URL.
        .filter(|permission| permission != "allow-get-boot-state")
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
    fn lens_grants_only_overlay_origins_and_commands() -> Result<(), String> {
        let CapabilityFile::Capability(grant) =
            CapabilityFile::from_str(include_str!("../capabilities/lens.json"))
                .map_err(|e| e.to_string())?
        else {
            return Err("expected one Lens capability".into());
        };

        assert_eq!(grant.identifier, "lens-window");
        assert_eq!(grant.windows, ["lens"]);
        assert!(grant.local);
        let urls = grant.remote.ok_or("missing overlay origins")?.urls;
        let origins = [
            "http://scuttle-lens.localhost/",
            "https://scuttle-lens.localhost/",
            "scuttle-lens://localhost/",
        ];
        assert_eq!(urls, origins.map(|origin| format!("{origin}*")));

        for (raw, origin) in urls.iter().zip(origins) {
            let pattern = UrlPattern::from_str(raw).map_err(|e| e.to_string())?;
            let matches = |url: &str| Url::parse(url).is_ok_and(|url| pattern.test(&url));

            assert!(matches(origin), "{raw} must match {origin}");
            assert!(!matches("http://127.0.0.1:5173/lens"));
            assert!(!matches("http://scuttle-lens.localhost.example/"));
            assert!(!matches("scuttle-lens://elsewhere/"));
        }

        assert_eq!(
            serde_json::to_value(grant.permissions).map_err(|e| e.to_string())?,
            serde_json::json!([
                "core:event:allow-listen",
                "core:event:allow-unlisten",
                "allow-get-lens-session",
                "allow-reveal-lens-overlay",
                "allow-submit-lens-capture",
                "allow-cancel-lens-capture"
            ])
        );

        Ok(())
    }

    #[test]
    fn grants_the_main_window_commands_to_one_exact_origin() -> Result<(), String> {
        let CapabilityFile::Capability(capability) =
            server_capability("http://127.0.0.1:4312")?.build()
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
        let permissions =
            serde_json::to_value(capability.permissions).map_err(|e| e.to_string())?;
        assert!(!permissions.to_string().contains("allow-get-boot-state"));
        assert!(matches("http://127.0.0.1:4312/"));
        assert!(matches("http://127.0.0.1:4312/settings?tab=1#x"));
        assert!(!matches("http://127.0.0.1:3000/"));
        assert!(!matches("http://localhost:4312/"));
        Ok(())
    }
}
