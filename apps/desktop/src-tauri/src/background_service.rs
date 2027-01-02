mod definition;
pub mod endpoint;
pub mod headless;
mod manager;
#[cfg(windows)]
mod relay_process;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use tokio::time::{sleep, timeout};

use crate::bridge::{BuildFlavor, Platform};
use crate::launcher::ShellLauncher;
use crate::server::{START_TIMEOUT, ServerHandle};
use crate::wsl;

use definition::{Definition, Launch};
use endpoint::Endpoint;
use manager::save;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Running,
    Stopped,
    NotInstalled,
    Unsupported,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceState {
    pub supported: bool,
    pub enabled: bool,
    pub status: Status,
    pub attached: bool,
    pub definition_path: Option<PathBuf>,
    pub error: Option<String>,
    pub reason: Option<String>,
}

impl ServiceState {
    pub fn unsupported(reason: &str) -> Self {
        Self {
            supported: false,
            enabled: false,
            status: Status::Unsupported,
            attached: false,
            definition_path: None,
            error: None,
            reason: Some(reason.into()),
        }
    }
}

pub const FIXED: &str =
    "The background service needs a bundled Scuttle server. This window uses a fixed server.";
pub const WSL: &str = "Choose Windows as the execution environment to use the background service.";

pub struct Service {
    definition: Definition,
    preference: PathBuf,
    db: PathBuf,
    http: reqwest::Client,
}

impl Service {
    pub fn new(
        launcher: &ShellLauncher,
        flavor: BuildFlavor,
        home: PathBuf,
        config: &Path,
        data: &Path,
        service_vars: Vec<(String, String)>,
        image: Option<PathBuf>,
    ) -> Result<Self, String> {
        if flavor == BuildFlavor::DevServer {
            return Err(FIXED.into());
        }
        if !launcher.db_path.is_absolute() {
            return Err(
                "Set SCUTTLE_DB_PATH to an absolute file path to enable the background service."
                    .into(),
            );
        }

        let spec = launcher.local_spec_for(None)?;
        let mut command = Launch {
            program: spec.program,
            script: launcher
                .resources
                .server_script
                .clone()
                .ok_or("Missing server script.")?,
            env: spec.env,
        };
        command
            .env
            .retain(|(k, _)| k != "SCUTTLE_EXIT_ON_STDIN_EOF" && k != "SCUTTLE_READY_TOKEN");
        command.env.extend(launcher.forwarded_env.clone());
        command.env.extend(service_vars);
        let mut files = vec![command.program.clone(), command.script.clone()];
        if let Some(image) = image {
            files = vec![image.clone()];
            command.program = image;
            command.script = headless::HEADLESS.into();
            command
                .env
                .retain(|(k, _)| k != "SCUTTLE_WEB_DIST_DIR" && k != "SCUTTLE_ASTACK_DIR");
        }
        if let Some(build) = wsl::runtime_cache_key(&files) {
            command.env.push(("SCUTTLE_RELAY_BUILD".into(), build));
        }

        let mut definition =
            Definition::new(Platform::current(), flavor, home, config, data, command);
        definition.command.env.push((
            "SCUTTLE_ENDPOINT_FILE".into(),
            definition.endpoint.display().to_string(),
        ));
        Ok(Self {
            definition,
            preference: data.join("desktop-service.json"),
            db: launcher.db_path.clone(),
            http: launcher.http.clone(),
        })
    }

    pub fn enabled(&self) -> bool {
        fs::read_to_string(&self.preference)
            .map_or_else(|_| self.definition.path.is_file(), |s| s == "true")
    }

    pub fn persist(&self, enabled: bool) -> Result<(), String> {
        save(&self.preference, if enabled { "true" } else { "false" })
    }

    pub fn state(
        &self,
        attached: bool,
        error: Option<String>,
        reason: Option<String>,
    ) -> ServiceState {
        let status = if attached {
            Status::Running
        } else if self.definition.path.is_file() {
            Status::Stopped
        } else {
            Status::NotInstalled
        };
        ServiceState {
            supported: true,
            enabled: self.enabled(),
            status,
            attached,
            definition_path: Some(self.definition.path.clone()),
            error,
            reason,
        }
    }

    async fn probe(&self) -> Option<Endpoint> {
        let endpoint = Endpoint::read(&self.definition.endpoint, &self.db)?;
        endpoint.healthy(&self.http).await.then_some(endpoint)
    }

    pub async fn attach(&self) -> Result<(ServerHandle, Option<String>), String> {
        let def = &self.definition;
        let rendered = def.render()?;
        let changed = fs::read_to_string(&def.path).ok().as_ref() != Some(&rendered);
        let current = self.probe().await;
        if !changed
            && def.active().await
            && let Some(endpoint) = current
        {
            return Ok((ServerHandle::attached(endpoint), None));
        }

        if def.platform == Platform::Win32 || (changed && def.path.exists()) {
            self.stop(true).await?;
        }
        save(&def.path, &rendered)?;
        let reason = def.start(changed).await?;
        let endpoint = timeout(START_TIMEOUT, async {
            loop {
                if let Some(endpoint) = self.probe().await {
                    break endpoint;
                }
                sleep(Duration::from_millis(150)).await;
            }
        })
        .await
        .map_err(|_| {
            format!(
                "{} did not become healthy. Check the service logs and try again.",
                def.name
            )
        })?;

        Ok((ServerHandle::attached(endpoint), reason))
    }

    pub async fn uninstall(&self, attached: bool) -> Result<(), String> {
        let def = &self.definition;
        let result = self.stop(true).await;
        if result.is_ok() || attached || def.platform != Platform::Linux || !def.path.is_file() {
            return result;
        }

        let wants = def
            .path
            .with_file_name("default.target.wants")
            .join(&def.name);
        if wants.is_symlink() || def.active().await || self.probe().await.is_some() {
            return result;
        }

        fs::remove_file(&def.path).map_err(|error| error.to_string())
    }

    pub async fn stop(&self, remove: bool) -> Result<(), String> {
        let def = &self.definition;
        if def.platform == Platform::Win32 || def.path.is_file() {
            def.stop(remove).await?;
        }
        #[cfg(windows)]
        self.stop_orphan().await?;

        timeout(Duration::from_secs(6), async {
            while self.probe().await.is_some() {
                sleep(Duration::from_millis(100)).await;
            }
        })
        .await
        .map_err(|_| {
            "The previous background service is still running. Restart Scuttle.".to_owned()
        })
    }

    /// Ends a relay that outlived its supervisor, which nothing else can stop.
    #[cfg(windows)]
    async fn stop_orphan(&self) -> Result<(), String> {
        let def = &self.definition;
        if !def.endpoint.is_file() {
            return Ok(());
        }

        let lock = headless::supervisor_lock(&def.path).map_err(|error| error.to_string())?;
        match lock.try_lock() {
            Ok(()) => {}
            // A supervisor is running, so its relay is not an orphan.
            Err(fs::TryLockError::WouldBlock) => return Ok(()),
            Err(fs::TryLockError::Error(error)) => return Err(error.to_string()),
        }

        let Some(orphan) = self.probe().await else {
            return Ok(());
        };
        orphan.terminate(&self.http, &def.command.program).await?;
        orphan.withdraw(&def.endpoint)
    }
}

#[cfg(test)]
mod tests;
