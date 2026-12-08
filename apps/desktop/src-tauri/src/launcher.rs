use std::path::PathBuf;

use crate::log::RotatingLog;
use crate::paths::Resources;
use crate::runtime::{BoxFuture, Launcher, Target};
use crate::server::{self, LocalEnv, START_TIMEOUT, ServerHandle, ServerSpec};
use crate::wsl::{self, LaunchScript, WslDistro};

const MISSING_SERVER: &str =
    "The bundled server (server/server.mjs) is missing. Reinstall Scuttle to restore it.";

/// Spawns the bundled server under the Bun sidecar locally, or under Bun inside a WSL distro.
pub struct ShellLauncher {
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
        let script = self.resources.server_script.clone().ok_or(MISSING_SERVER)?;
        let env = server::local_env(&LocalEnv {
            db_path: self.db_path.clone(),
            preferred_port: self.preferred_port,
            web_dist: self.resources.web_dist.clone(),
            astack: self.resources.astack.clone(),
        });

        Ok(ServerSpec {
            label: "Scuttle local server".into(),
            program: self.resources.bun.clone(),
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
