use serde::Serialize;

const BRIDGE_JS: &str = include_str!("bridge.js");
const BOOT_PLACEHOLDER: &str = "__SCUTTLE_BOOT__";

pub const WINDOW_STATE_EVENT: &str = "scuttle://window-state";
pub const SERVICE_STATE_EVENT: &str = "scuttle://background-service-state";
pub const RUNTIME_STATE_EVENT: &str = "scuttle://runtime-state";
pub const NAVIGATE_EVENT: &str = "scuttle://navigate";
pub const BEFORE_QUIT_EVENT: &str = "scuttle://before-quit";
pub const MOVED_TO_BACKGROUND_EVENT: &str = "scuttle://moved-to-background";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Platform {
    #[serde(rename = "darwin")]
    Darwin,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "win32")]
    Win32,
}

impl Platform {
    pub const fn current() -> Self {
        if cfg!(target_os = "macos") {
            Self::Darwin
        } else if cfg!(windows) {
            Self::Win32
        } else {
            Self::Linux
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub enum BuildFlavor {
    #[serde(rename = "stable")]
    #[default]
    Stable,
    #[serde(rename = "dev")]
    Dev,
    #[serde(rename = "dev-server")]
    DevServer,
}

impl BuildFlavor {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Dev => "dev",
            Self::DevServer => "dev-server",
        }
    }
}

/// The `DesktopInfo` wire shape.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    pub platform: Platform,
    pub app_version: String,
    pub flavor: BuildFlavor,
    pub server_url: String,
}

/// The script that defines `window.scuttleDesktop`, with the boot info inlined as JSON.
pub fn init_script(info: &DesktopInfo) -> String {
    let boot = serde_json::to_string(info).unwrap_or_else(|_| "{}".to_owned());

    BRIDGE_JS.replacen(BOOT_PLACEHOLDER, &boot, 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CAPABILITY: &str = include_str!("../capabilities/default.json");
    const BOOT_HTML: &str = include_str!("../../boot/index.html");
    const BUILD_RS: &str = include_str!("../build.rs");
    const LIB_RS: &str = include_str!("lib.rs");
    const CONTRACT_METHODS: [&str; 37] = [
        "info",
        "getDesktopInfo",
        "openExternal",
        "openFolder",
        "saveFile",
        "minimizeWindow",
        "toggleMaximizeWindow",
        "endWindowMove",
        "closeWindow",
        "getWindowState",
        "onWindowStateChange",
        "onNavigate",
        "onBeforeQuit",
        "getUpdateState",
        "checkForDesktopUpdate",
        "downloadDesktopUpdate",
        "applyDesktopUpdate",
        "setUpdateTrack",
        "onUpdateStateChange",
        "setVoiceGlobalShortcut",
        "onVoiceHotkey",
        "setVoiceHudState",
        "setLensGlobalShortcut",
        "setLensTarget",
        "triggerLensCapture",
        "onLensSubmit",
        "onLensError",
        "getRuntimeState",
        "setRuntimePreference",
        "restartBackend",
        "onRuntimeStateChange",
        "getBackgroundServiceState",
        "setBackgroundServiceEnabled",
        "onBackgroundServiceStateChange",
        "getKeepRunningInBackground",
        "setKeepRunningInBackground",
        "onMovedToBackground",
    ];

    fn invoked_commands(source: &str) -> Vec<&str> {
        let mut commands: Vec<&str> = ["invoke(\"", "fireAndForget(\""]
            .iter()
            .flat_map(|call| source.split(call).skip(1))
            .filter_map(|rest| rest.split('"').next())
            .collect();
        commands.sort_unstable();
        commands.dedup();
        commands
    }

    fn info() -> DesktopInfo {
        DesktopInfo {
            platform: Platform::Win32,
            app_version: "0.5.1".into(),
            flavor: BuildFlavor::Stable,
            server_url: "http://127.0.0.1:4312".into(),
        }
    }

    #[test]
    fn inlines_the_boot_info_once() {
        let script = init_script(&info());

        assert_eq!(BRIDGE_JS.matches(BOOT_PLACEHOLDER).count(), 1);
        assert!(script.ends_with(
            "})(window, {\"platform\":\"win32\",\"appVersion\":\"0.5.1\",\"flavor\":\"stable\",\"serverUrl\":\"http://127.0.0.1:4312\"});\n"
        ));
    }

    #[test]
    fn exposes_every_bridge_method() {
        for method in CONTRACT_METHODS {
            let defined = [",", ":"]
                .iter()
                .any(|end| BRIDGE_JS.contains(&format!("      {method}{end}")));
            assert!(defined, "bridge is missing {method}");
        }
    }

    #[test]
    fn listens_on_the_event_names_the_shell_emits() {
        for event in [
            WINDOW_STATE_EVENT,
            RUNTIME_STATE_EVENT,
            SERVICE_STATE_EVENT,
            NAVIGATE_EVENT,
            BEFORE_QUIT_EVENT,
            MOVED_TO_BACKGROUND_EVENT,
            crate::updater::EVENT,
            crate::voice::HOTKEY_EVENT,
            crate::lens::SUBMIT_EVENT,
            crate::lens::ERROR_EVENT,
        ] {
            assert!(BRIDGE_JS.contains(&format!("\"{event}\"")), "{event}");
        }
    }

    #[test]
    fn the_capability_grants_every_command_the_pages_invoke() {
        let mut commands = invoked_commands(BRIDGE_JS);
        commands.extend(invoked_commands(BOOT_HTML));
        assert!(commands.len() > 15, "{commands:?}");

        check_commands(&commands, CAPABILITY);
    }

    #[test]
    fn lens_commands_are_registered_and_isolated_from_main() {
        let script = include_str!("lens_bridge.js");
        let capability = include_str!("../capabilities/lens.json");
        let commands = invoked_commands(script);

        assert!(script.contains(crate::lens::SESSION_EVENT));
        assert_eq!(
            commands,
            [
                "cancel_lens_capture",
                "get_lens_session",
                "reveal_lens_overlay",
                "submit_lens_capture"
            ]
        );
        check_commands(&commands, capability);

        for command in commands {
            assert!(!CAPABILITY.contains(&format!("allow-{}", command.replace('_', "-"))));
        }
    }

    fn check_commands(commands: &[&str], capability: &str) {
        for command in commands {
            let permission = format!("\"allow-{}\"", command.replace('_', "-"));
            assert!(
                capability.contains(&permission),
                "{permission} is not granted"
            );
            let handler = format!("commands::{command},");
            assert!(LIB_RS.contains(&handler), "{command} is not registered");
            assert!(
                BUILD_RS.contains(&format!("\"{command}\"")),
                "{command} has no permission"
            );
        }
    }
}
