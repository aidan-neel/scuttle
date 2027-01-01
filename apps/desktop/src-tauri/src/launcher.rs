use std::path::PathBuf;

use crate::log::RotatingLog;
use crate::paths::Resources;
use crate::runtime::{BoxFuture, Launcher, Target};
use crate::self_dev::{self, SelfDevOverride};
use crate::server::{self, START_TIMEOUT, ServerHandle, ServerSpec};
use crate::wsl::{self, LaunchScript, WslDistro};

const MISSING_SERVER: &str =
    "The bundled server (server/server.mjs) is missing. Reinstall Scuttle to restore it.";

struct LocalEnv {
    db_path: PathBuf,
    preferred_port: u16,
    web_dist: Option<PathBuf>,
    astack: Option<PathBuf>,
}

/// The server reads these on boot. `SCUTTLE_EXIT_ON_STDIN_EOF` ties its life to our stdin pipe,
/// and `SCUTTLE_READY_TOKEN` adds the login token to its ready line.
fn local_env(env: &LocalEnv) -> Vec<(String, String)> {
    let mut vars = vec![
        ("SCUTTLE_HOST", "127.0.0.1".to_owned()),
        ("SCUTTLE_PORT", env.preferred_port.to_string()),
        ("SCUTTLE_PORT_FALLBACK", "1".to_owned()),
        ("SCUTTLE_DB_PATH", env.db_path.display().to_string()),
        ("SCUTTLE_SEED_CWD_PROJECT", "0".to_owned()),
        ("SCUTTLE_EXIT_ON_STDIN_EOF", "1".to_owned()),
        ("SCUTTLE_READY_TOKEN", "1".to_owned()),
    ];
    if let Some(dir) = &env.web_dist {
        vars.push(("SCUTTLE_WEB_DIST_DIR", dir.display().to_string()));
    }
    if let Some(dir) = &env.astack {
        vars.push(("SCUTTLE_ASTACK_DIR", dir.display().to_string()));
    }

    vars.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()
}

/// Spawns the bundled server under the Bun sidecar locally, or under Bun inside a WSL distro.
pub struct ShellLauncher {
    pub data_dir: PathBuf,
    pub resources: Resources,
    pub server_log: RotatingLog,
    pub http: reqwest::Client,
    pub db_path: PathBuf,
    pub preferred_port: u16,
    pub wsl_data_folder: &'static str,
    pub forwarded_env: Vec<(String, String)>,
}

impl ShellLauncher {
    fn local_spec(&self) -> Result<ServerSpec, String> {
        self.local_spec_for(self_dev::read_active_override(&self.data_dir))
    }

    pub(crate) fn local_spec_for(
        &self,
        candidate: Option<SelfDevOverride>,
    ) -> Result<ServerSpec, String> {
        let (script, web_dist, generation) = match candidate {
            Some(build) => (
                build.server_script,
                build
                    .web_dist_dir
                    .or_else(|| self.resources.web_dist.clone()),
                Some(build.generation_id),
            ),
            None => (
                self.resources.server_script.clone().ok_or(MISSING_SERVER)?,
                self.resources.web_dist.clone(),
                None,
            ),
        };
        let mut env = local_env(&LocalEnv {
            db_path: self.db_path.clone(),
            preferred_port: self.preferred_port,
            web_dist,
            astack: self.resources.astack.clone(),
        });
        if let Some(id) = generation {
            env.push(("SCUTTLE_SELF_DEV_ACTIVE_GENERATION".into(), id));
        }

        Ok(ServerSpec {
            label: "Scuttle local server".into(),
            program: self.resources.bun.clone()?,
            args: vec![script.display().to_string()],
            env,
            log: self.server_log.clone(),
            wsl_distro: None,
            start_timeout: START_TIMEOUT,
        })
    }

    fn wsl_spec(&self, distro: String) -> Result<ServerSpec, String> {
        let script = self
            .resources
            .server_script
            .as_deref()
            .ok_or(MISSING_SERVER)?;
        let web = self.resources.web_dist.as_deref();
        let astack = self.resources.astack.as_deref();
        let cache_key = wsl::runtime_cache_key(&wsl::cache_key_inputs(script, web, astack));
        let (script, web, astack) = (
            script.display().to_string(),
            web.map(|dir| dir.display().to_string()),
            astack.map(|dir| dir.display().to_string()),
        );
        let launch = wsl::launch_script(&LaunchScript {
            server_script_win: &script,
            web_dist_win: web.as_deref(),
            astack_win: astack.as_deref(),
            data_folder: self.wsl_data_folder,
            preferred_port: self.preferred_port,
            cache_key: cache_key.as_deref(),
            forwarded_env: self.forwarded_env.clone(),
        });

        Ok(ServerSpec {
            label: format!("Scuttle server in WSL ({distro})"),
            program: PathBuf::from("wsl.exe"),
            args: wsl::spawn_args(&distro, &launch),
            env: Vec::new(),
            log: self.server_log.clone(),
            wsl_distro: Some(distro),
            start_timeout: START_TIMEOUT,
        })
    }
}

impl Launcher for ShellLauncher {
    fn start(&self, target: Target) -> BoxFuture<Result<ServerHandle, String>> {
        let spec = match target {
            Target::Local => self.local_spec(),
            Target::Wsl(distro) => self.wsl_spec(distro),
        };
        let http = self.http.clone();

        Box::pin(async move { server::spawn(spec?, &http).await })
    }

    fn list_distros(&self) -> BoxFuture<Vec<WslDistro>> {
        Box::pin(wsl::list_distros())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::test_support::{http_client, scratch_dir};
    use std::path::Path;

    pub(crate) fn launcher(data: &Path) -> ShellLauncher {
        ShellLauncher {
            data_dir: data.to_path_buf(),
            resources: Resources {
                bun: Ok(data.join("bun")),
                server_script: Some(data.join("server.mjs")),
                web_dist: Some(data.join("web")),
                astack: Some(data.join("astack")),
            },
            server_log: RotatingLog::new(data, "test.log", 1024),
            http: http_client(),
            db_path: data.join("state.sqlite"),
            preferred_port: 5444,
            wsl_data_folder: "test",
            forwarded_env: vec![],
        }
    }

    #[test]
    fn uses_only_valid_local_builds_and_falls_back_to_bundled_assets()
    -> Result<(), Box<dyn std::error::Error>> {
        let data = scratch_dir("launcher-self-dev");
        let launcher = launcher(&data);
        let baseline = launcher.local_spec()?;
        let mut config = self_dev::stage_test_build(&data)?;
        let candidate = launcher.local_spec()?;
        let generation = (
            "SCUTTLE_SELF_DEV_ACTIVE_GENERATION".into(),
            "candidate".into(),
        );
        assert_eq!(
            candidate.args,
            [config.server_script.canonicalize()?.display().to_string()]
        );
        assert!(candidate.env.contains(&generation));
        let web = config
            .web_dist_dir
            .take()
            .ok_or("missing test web directory")?;
        assert!(candidate.env.contains(&(
            "SCUTTLE_WEB_DIST_DIR".into(),
            web.canonicalize()?.display().to_string()
        )));

        std::fs::write(
            data.join("self-dev-runtime.json"),
            serde_json::to_vec(&config)?,
        )?;
        let server_only = launcher.local_spec()?;
        let mut expected = baseline.env.clone();
        expected.push(generation);
        assert_eq!(server_only.env, expected);
        assert_eq!(server_only.args, candidate.args);

        std::fs::remove_file(config.server_script)?;
        let fallback = launcher.local_spec()?;
        assert_eq!(fallback.args, baseline.args);
        assert_eq!(fallback.env, baseline.env);
        std::fs::remove_dir_all(data)?;
        Ok(())
    }

    #[test]
    fn builds_the_local_server_environment() {
        let env = local_env(&LocalEnv {
            db_path: PathBuf::from("/data/state.sqlite"),
            preferred_port: 4312,
            web_dist: Some(PathBuf::from("/res/web")),
            astack: None,
        });
        let get = |key: &str| env.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str());

        assert_eq!(get("SCUTTLE_HOST"), Some("127.0.0.1"));
        assert_eq!(get("SCUTTLE_PORT"), Some("4312"));
        assert_eq!(get("SCUTTLE_EXIT_ON_STDIN_EOF"), Some("1"));
        assert_eq!(get("SCUTTLE_READY_TOKEN"), Some("1"));
        assert_eq!(get("SCUTTLE_DB_PATH"), Some("/data/state.sqlite"));
        assert_eq!(get("SCUTTLE_WEB_DIST_DIR"), Some("/res/web"));
        assert_eq!(get("SCUTTLE_ASTACK_DIR"), None);
    }
}
