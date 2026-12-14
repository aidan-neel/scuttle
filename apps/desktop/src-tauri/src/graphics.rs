use std::fs::{self, OpenOptions};
use std::path::Path;

use serde::Serialize;
use tauri::WebviewWindow;

use crate::bridge::Platform;

const DRI_DIR: &str = "/dev/dri";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum GraphicsMode {
    Hardware,
    Software,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum GraphicsReason {
    PlatformNative,
    RenderNodeAvailable,
    NoRenderNodeAccess,
    EnvOverride,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphicsPolicy {
    pub mode: GraphicsMode,
    pub reason: GraphicsReason,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GraphicsEnv {
    pub hardware_acceleration: Option<String>,
    pub webkit_disable_compositing_mode: Option<String>,
    pub webkit_disable_dmabuf_renderer: Option<String>,
    pub libgl_always_software: Option<String>,
}

impl GraphicsEnv {
    pub fn read(read: &impl Fn(&str) -> Option<String>) -> Self {
        let get = |key: &str| {
            read(key)
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        };

        Self {
            hardware_acceleration: get("SCUTTLE_HARDWARE_ACCELERATION"),
            webkit_disable_compositing_mode: get("WEBKIT_DISABLE_COMPOSITING_MODE"),
            webkit_disable_dmabuf_renderer: get("WEBKIT_DISABLE_DMABUF_RENDERER"),
            libgl_always_software: get("LIBGL_ALWAYS_SOFTWARE"),
        }
    }
}

fn is_disabled_override(value: Option<&str>) -> bool {
    value.is_some_and(|raw| {
        matches!(
            raw.to_ascii_lowercase().as_str(),
            "0" | "false" | "off" | "no" | "disabled" | "software"
        )
    })
}

fn is_truthy_flag(value: Option<&str>) -> bool {
    value.is_some_and(|raw| {
        !matches!(
            raw.to_ascii_lowercase().as_str(),
            "0" | "false" | "off" | "no"
        )
    })
}

pub fn has_accessible_render_node(dri_dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dri_dir) else {
        return false;
    };

    entries.flatten().any(|entry| {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            return false;
        };
        if !name.starts_with("renderD") {
            return false;
        }
        OpenOptions::new()
            .read(true)
            .write(true)
            .open(entry.path())
            .is_ok()
    })
}

pub fn resolve_policy(
    platform: Platform,
    env: &GraphicsEnv,
    render_node_available: bool,
) -> GraphicsPolicy {
    if is_disabled_override(env.hardware_acceleration.as_deref()) {
        return GraphicsPolicy {
            mode: GraphicsMode::Software,
            reason: GraphicsReason::EnvOverride,
        };
    }

    if platform != Platform::Linux {
        return GraphicsPolicy {
            mode: GraphicsMode::Hardware,
            reason: GraphicsReason::PlatformNative,
        };
    }

    if is_truthy_flag(env.webkit_disable_compositing_mode.as_deref())
        || is_truthy_flag(env.webkit_disable_dmabuf_renderer.as_deref())
        || is_truthy_flag(env.libgl_always_software.as_deref())
    {
        return GraphicsPolicy {
            mode: GraphicsMode::Software,
            reason: GraphicsReason::EnvOverride,
        };
    }

    if render_node_available {
        GraphicsPolicy {
            mode: GraphicsMode::Hardware,
            reason: GraphicsReason::RenderNodeAvailable,
        }
    } else {
        GraphicsPolicy {
            mode: GraphicsMode::Software,
            reason: GraphicsReason::NoRenderNodeAccess,
        }
    }
}

pub fn detect_policy(platform: Platform, env: &GraphicsEnv) -> GraphicsPolicy {
    let render_node = platform == Platform::Linux && has_accessible_render_node(Path::new(DRI_DIR));
    resolve_policy(platform, env, render_node)
}

#[cfg(target_os = "linux")]
pub fn apply_to_webview(window: &WebviewWindow, policy: GraphicsPolicy) {
    use webkit2gtk::{HardwareAccelerationPolicy, SettingsExt, WebViewExt};

    let _ = window.with_webview(move |webview| {
        if let Some(settings) = webview.inner().settings() {
            let webkit_policy = match policy.mode {
                GraphicsMode::Hardware => HardwareAccelerationPolicy::Always,
                GraphicsMode::Software => HardwareAccelerationPolicy::Never,
            };
            settings.set_hardware_acceleration_policy(webkit_policy);
        }
    });
}

#[cfg(not(target_os = "linux"))]
pub fn apply_to_webview(_window: &WebviewWindow, _policy: GraphicsPolicy) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enables_linux_hardware_acceleration_only_when_render_node_is_accessible() {
        let env = GraphicsEnv::default();

        assert_eq!(
            resolve_policy(Platform::Linux, &env, true),
            GraphicsPolicy {
                mode: GraphicsMode::Hardware,
                reason: GraphicsReason::RenderNodeAvailable,
            }
        );
        assert_eq!(
            resolve_policy(Platform::Linux, &env, false),
            GraphicsPolicy {
                mode: GraphicsMode::Software,
                reason: GraphicsReason::NoRenderNodeAccess,
            }
        );
    }

    #[test]
    fn never_forces_linux_gpu_without_render_node_even_when_requested() {
        let env = GraphicsEnv {
            hardware_acceleration: Some("on".to_owned()),
            ..GraphicsEnv::default()
        };

        assert_eq!(
            resolve_policy(Platform::Linux, &env, false),
            GraphicsPolicy {
                mode: GraphicsMode::Software,
                reason: GraphicsReason::NoRenderNodeAccess,
            }
        );
    }

    #[test]
    fn respects_explicit_software_and_webkit_overrides() {
        for value in ["off", "0", "false", "software", "DISABLED"] {
            let env = GraphicsEnv {
                hardware_acceleration: Some(value.to_owned()),
                ..GraphicsEnv::default()
            };
            assert_eq!(
                resolve_policy(Platform::Linux, &env, true),
                GraphicsPolicy {
                    mode: GraphicsMode::Software,
                    reason: GraphicsReason::EnvOverride,
                }
            );
            assert_eq!(
                resolve_policy(Platform::Darwin, &env, false),
                GraphicsPolicy {
                    mode: GraphicsMode::Software,
                    reason: GraphicsReason::EnvOverride,
                }
            );
        }

        let dmabuf_off = GraphicsEnv {
            webkit_disable_dmabuf_renderer: Some("1".to_owned()),
            ..GraphicsEnv::default()
        };
        assert_eq!(
            resolve_policy(Platform::Linux, &dmabuf_off, true),
            GraphicsPolicy {
                mode: GraphicsMode::Software,
                reason: GraphicsReason::EnvOverride,
            }
        );

        let libgl_sw = GraphicsEnv {
            libgl_always_software: Some("1".to_owned()),
            ..GraphicsEnv::default()
        };
        assert_eq!(
            resolve_policy(Platform::Linux, &libgl_sw, true),
            GraphicsPolicy {
                mode: GraphicsMode::Software,
                reason: GraphicsReason::EnvOverride,
            }
        );

        let disabled_zero = GraphicsEnv {
            webkit_disable_dmabuf_renderer: Some("0".to_owned()),
            ..GraphicsEnv::default()
        };
        assert_eq!(
            resolve_policy(Platform::Linux, &disabled_zero, true),
            GraphicsPolicy {
                mode: GraphicsMode::Hardware,
                reason: GraphicsReason::RenderNodeAvailable,
            }
        );
    }

    #[test]
    fn keeps_native_gpu_compositing_on_macos_and_windows() {
        let env = GraphicsEnv::default();

        assert_eq!(
            resolve_policy(Platform::Darwin, &env, false),
            GraphicsPolicy {
                mode: GraphicsMode::Hardware,
                reason: GraphicsReason::PlatformNative,
            }
        );
        assert_eq!(
            resolve_policy(Platform::Win32, &env, false),
            GraphicsPolicy {
                mode: GraphicsMode::Hardware,
                reason: GraphicsReason::PlatformNative,
            }
        );
    }

    #[test]
    fn probes_render_nodes_safely_in_isolated_directory() {
        let dir = crate::test_support::scratch_dir("graphics-dri");
        assert!(!has_accessible_render_node(&dir));

        fs::create_dir_all(&dir).unwrap_or_else(|error| panic!("mkdir {dir:?}: {error}"));
        fs::write(dir.join("card1"), b"").unwrap_or_else(|error| panic!("write card1: {error}"));
        assert!(!has_accessible_render_node(&dir));

        fs::write(dir.join("renderD128"), b"")
            .unwrap_or_else(|error| panic!("write renderD128: {error}"));
        assert!(has_accessible_render_node(&dir));

        let _ = fs::remove_dir_all(&dir);
    }
}
