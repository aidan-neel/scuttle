use std::path::{Path, PathBuf};

const DEFAULT_PORT: u16 = 4312;
const DB_FILE: &str = "state.sqlite";
/// Electrobun builds kept their data one level down, in a folder named after the channel.
const LEGACY_DATA_FOLDERS: [&str; 2] = ["stable", "canary"];

/// Environment overrides, read once at startup.
#[derive(Clone, Debug, Default)]
pub struct Env {
    pub server_url: Option<String>,
    pub web_dev_url: Option<String>,
    pub runtime_mode: Option<String>,
    pub wsl_distro: Option<String>,
    pub db_path: Option<PathBuf>,
    pub port: Option<String>,
    pub service_vars: Vec<(String, String)>,
    pub update_repo: Option<String>,
    pub auto_update: Option<String>,
    pub graphics: crate::graphics::GraphicsEnv,
    pub forwarded: Vec<(String, String)>,
}

impl Env {
    pub fn read(read: impl Fn(&str) -> Option<String>) -> Self {
        let get = |key: &str| {
            read(key)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };

        let path = read("PATH").unwrap_or_default();
        #[cfg(target_os = "linux")]
        let path = match (get("APPIMAGE"), get("APPDIR")) {
            (Some(_), Some(mount)) => path
                .split(':')
                .filter(|entry| !Path::new(entry).starts_with(&mount))
                .collect::<Vec<_>>()
                .join(":"),
            _ => path,
        };

        let mut service_vars = vec![("PATH".to_owned(), path)];
        for key in ["SCUTTLE_HOME", "SCUTTLE_DATA_DIR"] {
            if let Some(value) = get(key) {
                let resolved =
                    std::path::absolute(&value).map_or(value, |v| v.display().to_string());
                service_vars.push((key.to_owned(), resolved));
            }
        }

        Self {
            server_url: get("SCUTTLE_SERVER_URL"),
            web_dev_url: get("SCUTTLE_WEB_DEV_URL"),
            runtime_mode: get("SCUTTLE_RUNTIME_MODE"),
            wsl_distro: get("SCUTTLE_WSL_DISTRO"),
            db_path: get("SCUTTLE_DB_PATH").map(PathBuf::from),
            service_vars,
            port: get("SCUTTLE_PORT").or_else(|| get("SCUTTLE_DESKTOP_PORT")),
            update_repo: get("SCUTTLE_UPDATE_REPO"),
            auto_update: get("SCUTTLE_AUTO_UPDATE"),
            graphics: crate::graphics::GraphicsEnv::read(&read),
            forwarded: crate::wsl::forwarded_env(&read),
        }
    }

    pub fn preferred_port(&self) -> u16 {
        self.port
            .as_deref()
            .and_then(|port| port.parse().ok())
            .unwrap_or(DEFAULT_PORT)
    }
}

/// Keeps reading an Electrobun-era database in place so upgrading users keep their state.
pub fn db_path(data_dir: &Path, explicit: Option<&Path>) -> PathBuf {
    if let Some(path) = explicit {
        return path.to_path_buf();
    }

    let current = data_dir.join(DB_FILE);
    if current.exists() {
        return current;
    }

    LEGACY_DATA_FOLDERS
        .iter()
        .map(|folder| data_dir.join(folder).join(DB_FILE))
        .find(|legacy| legacy.exists())
        .unwrap_or(current)
}

/// The files `tauri.bundle.conf.json` ships beside the app: a Bun sidecar and the server bundle.
/// `bun` holds the reason a release build cannot run the server when the sidecar is missing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Resources {
    pub bun: Result<PathBuf, String>,
    pub server_script: Option<PathBuf>,
    pub web_dist: Option<PathBuf>,
    pub astack: Option<PathBuf>,
}

/// Only debug builds fall back to `bun` on `PATH`; a release must run its own sidecar.
pub fn resolve_resources(
    roots: &[PathBuf],
    exe_dir: Option<&Path>,
    allow_path_bun: bool,
) -> Resources {
    let find = |relative: &str, sentinel: &str| {
        roots
            .iter()
            .map(|root| root.join(relative))
            .find(|dir| dir.join(sentinel).exists())
    };
    let sidecar_name = format!("scuttle-bun{}", std::env::consts::EXE_SUFFIX);
    let sidecar = exe_dir.map_or_else(
        || PathBuf::from(&sidecar_name),
        |dir| dir.join(&sidecar_name),
    );
    let bun = if sidecar.is_file() {
        Ok(sidecar)
    } else if allow_path_bun {
        Ok(PathBuf::from("bun"))
    } else {
        Err(format!(
            "The bundled Bun runtime ({}) is missing. Reinstall Scuttle to restore it.",
            sidecar.display()
        ))
    };

    Resources {
        bun,
        server_script: find("server", "server.mjs").map(|dir| dir.join("server.mjs")),
        web_dist: find("web", "index.html"),
        astack: find("astack", "skills"),
    }
}

/// Bundled resources first; debug builds also look at the staged copy in `src-tauri/resources`.
pub fn resource_roots(resource_dir: Option<PathBuf>) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = resource_dir.into_iter().collect();
    if cfg!(debug_assertions) {
        roots.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources"));
    }

    roots
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;
    use std::fs;

    #[cfg(target_os = "linux")]
    #[test]
    fn keeps_the_service_path_stable_across_appimage_mounts() {
        let env = Env::read(|key| match key {
            "APPIMAGE" => Some("/opt/Scuttle.AppImage".into()),
            "APPDIR" => Some("/tmp/.mount_example".into()),
            "PATH" => Some("/tmp/.mount_example/bin/:/home/user/.local/bin:/usr/bin".into()),
            _ => None,
        });
        assert_eq!(
            env.service_vars,
            [("PATH".into(), "/home/user/.local/bin:/usr/bin".into())]
        );
    }

    #[test]
    fn service_preserves_the_desktop_account_and_pairing_directories() -> std::io::Result<()> {
        let env = Env::read(|key| match key {
            "SCUTTLE_HOME" | "SCUTTLE_DATA_DIR" => Some("profile".into()),
            _ => None,
        });
        let profile = std::path::absolute("profile")?;
        for key in ["SCUTTLE_HOME", "SCUTTLE_DATA_DIR"] {
            assert!(
                env.service_vars
                    .contains(&(key.to_owned(), profile.display().to_string()))
            );
        }
        Ok(())
    }

    #[test]
    fn reads_trimmed_env_overrides_once() {
        let env = Env::read(|key| match key {
            "SCUTTLE_SERVER_URL" => Some("  ".into()),
            "SCUTTLE_DESKTOP_PORT" => Some(" 5000 ".into()),
            "DO_NOT_TRACK" => Some("1".into()),
            _ => None,
        });

        assert_eq!(env.server_url, None);
        assert_eq!(env.preferred_port(), 5000);
        assert_eq!(env.forwarded, [("DO_NOT_TRACK".to_owned(), "1".to_owned())]);
        assert_eq!(Env::default().preferred_port(), DEFAULT_PORT);
    }

    #[test]
    fn prefers_an_explicit_then_current_then_legacy_database() -> std::io::Result<()> {
        let dir = scratch_dir("db-path");
        fs::create_dir_all(dir.join("stable"))?;
        fs::write(dir.join("stable").join(DB_FILE), b"")?;

        assert_eq!(
            db_path(&dir, Some(Path::new("/x.sqlite"))),
            PathBuf::from("/x.sqlite")
        );
        assert_eq!(db_path(&dir, None), dir.join("stable").join(DB_FILE));
        fs::write(dir.join(DB_FILE), b"")?;
        assert_eq!(db_path(&dir, None), dir.join(DB_FILE));
        let _ = fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn finds_bundled_resources_and_falls_back_to_bun_on_path_in_debug() -> std::io::Result<()> {
        let root = scratch_dir("resources");
        fs::create_dir_all(root.join("server"))?;
        fs::create_dir_all(root.join("astack/skills"))?;
        fs::write(root.join("server/server.mjs"), b"")?;

        let found = resolve_resources(&[PathBuf::from("/missing"), root.clone()], None, true);

        assert_eq!(found.server_script, Some(root.join("server/server.mjs")));
        assert_eq!(found.astack, Some(root.join("astack")));
        assert_eq!(found.web_dist, None);
        assert_eq!(found.bun, Ok(PathBuf::from("bun")));
        let _ = fs::remove_dir_all(root);
        Ok(())
    }

    #[test]
    fn names_the_missing_sidecar_instead_of_using_bun_on_path_in_release() -> std::io::Result<()> {
        let exe_dir = scratch_dir("sidecar");
        fs::create_dir_all(&exe_dir)?;
        let sidecar = exe_dir.join(format!("scuttle-bun{}", std::env::consts::EXE_SUFFIX));

        let missing = resolve_resources(&[], Some(&exe_dir), false).bun;
        fs::write(&sidecar, b"")?;
        let found = resolve_resources(&[], Some(&exe_dir), false).bun;

        let message = missing.err().unwrap_or_default();
        assert!(
            message.contains(&sidecar.display().to_string()),
            "{message}"
        );
        assert_eq!(found, Ok(sidecar));
        let _ = fs::remove_dir_all(exe_dir);
        Ok(())
    }
}
