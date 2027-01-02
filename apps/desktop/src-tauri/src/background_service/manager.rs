use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use tokio::process::Command;
use tokio::time::{sleep, timeout};

use super::definition::Definition;
use super::headless::{HEADLESS, registry_args, supervisor_lock};
use crate::bridge::Platform;
use crate::wsl::hide_console;

async fn execute(program: &str, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null()).kill_on_drop(true);
    hide_console(&mut command);

    let output = timeout(Duration::from_secs(12), command.output())
        .await
        .map_err(|_| format!("{program} timed out."))?
        .map_err(|e| format!("Could not run {program}: {e}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned());
    }
    Err(format!(
        "{program} failed ({}): {}",
        output.status,
        String::from_utf8_lossy(&output.stderr).trim()
    ))
}

async fn registry(name: &str, exe: Option<&Path>) -> Result<(), String> {
    let args = registry_args(name, exe);
    let args: Vec<_> = args.iter().map(String::as_str).collect();
    execute("reg.exe", &args).await.map(|_| ())
}

async fn domain() -> Result<String, String> {
    let uid = execute("/usr/bin/id", &["-u"]).await?;
    Ok(format!("gui/{uid}"))
}

fn ensure_parent(path: &Path) -> Result<(), String> {
    let dir = path.parent().ok_or("Missing service directory.")?;
    fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))
}

pub fn save(path: &Path, text: &str) -> Result<(), String> {
    ensure_parent(path)?;
    let stage = path.with_extension("tmp");
    fs::write(&stage, text)
        .and_then(|()| fs::rename(stage, path))
        .map_err(|e| format!("Cannot save {}: {e}", path.display()))
}

impl Definition {
    pub async fn active(&self) -> bool {
        match self.platform {
            Platform::Linux => execute("systemctl", &["--user", "is-active", &self.name])
                .await
                .is_ok(),
            Platform::Darwin => {
                let Ok(domain) = domain().await else {
                    return false;
                };
                execute("launchctl", &["print", &format!("{domain}/{}", self.name)])
                    .await
                    .is_ok_and(|s| s.contains("state = running"))
            }
            Platform::Win32 => supervisor_lock(&self.path)
                .is_ok_and(|lock| matches!(lock.try_lock(), Err(fs::TryLockError::WouldBlock))),
        }
    }

    pub async fn start(&self, changed: bool) -> Result<Option<String>, String> {
        let name = self.name.as_str();
        match self.platform {
            Platform::Linux => {
                let hint = |e: String| {
                    format!(
                        "{e} From a systemd login session, run systemctl --user enable --now {name}."
                    )
                };
                execute("systemctl", &["--user", "daemon-reload"])
                    .await
                    .map_err(hint)?;
                execute("systemctl", &["--user", "enable", name])
                    .await
                    .map_err(hint)?;
                execute("systemctl", &["--user", "restart", name])
                    .await
                    .map_err(hint)?;
                if execute("loginctl", &["--no-ask-password", "enable-linger"])
                    .await
                    .is_err()
                {
                    return Ok(Some(
                        "Run loginctl enable-linger to stay online after signing out.".into(),
                    ));
                }
            }
            Platform::Darwin => {
                ensure_parent(&self.log_path())?;
                let domain = domain().await?;
                let job = format!("{domain}/{name}");
                let loaded = execute("launchctl", &["print", &job]).await.is_ok();
                if loaded && changed {
                    execute("launchctl", &["bootout", &job]).await?;
                }
                if changed || !loaded {
                    execute(
                        "launchctl",
                        &["bootstrap", &domain, &self.path.to_string_lossy()],
                    )
                    .await?;
                }
                execute("launchctl", &["kickstart", &job]).await?;
            }
            Platform::Win32 => {
                let exe = std::env::current_exe().map_err(|e| e.to_string())?;
                registry(name, Some(&exe)).await?;
                let mut command = Command::new(exe);
                hide_console(&mut command);
                let mut child = command
                    .arg(HEADLESS)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .map_err(|e| e.to_string())?;
                tokio::spawn(async move {
                    let _ = child.wait().await;
                });
            }
        }
        Ok(None)
    }

    async fn stop_windows(&self) -> Result<(), String> {
        let name = self.name.as_str();
        if let Err(error) = registry(name, None).await
            && execute("reg.exe", &["query", super::headless::RUN, "/v", name])
                .await
                .is_ok()
        {
            return Err(error);
        }
        // Removing the file tells the supervisor to stop. An earlier attempt may have removed it.
        if let Err(error) = fs::remove_file(&self.path)
            && error.kind() != ErrorKind::NotFound
        {
            return Err(format!("Cannot remove {}: {error}", self.path.display()));
        }
        timeout(Duration::from_secs(10), async {
            while self.active().await {
                sleep(Duration::from_millis(100)).await;
            }
        })
        .await
        .map_err(|_| "Scuttle did not stop. Restart Windows and try again.")?;
        Ok(())
    }

    pub async fn stop(&self, remove: bool) -> Result<(), String> {
        let name = self.name.as_str();
        match self.platform {
            Platform::Linux => {
                execute("systemctl", &["--user", "disable", "--now", name]).await?;
            }
            Platform::Darwin => {
                let job = format!("{}/{name}", domain().await?);
                if execute("launchctl", &["print", &job]).await.is_ok() {
                    execute("launchctl", &["bootout", &job]).await?;
                }
            }
            Platform::Win32 => return self.stop_windows().await,
        }
        if remove {
            fs::remove_file(&self.path).map_err(|e| e.to_string())?;
            if self.platform == Platform::Linux {
                execute("systemctl", &["--user", "daemon-reload"]).await?;
            }
        }
        Ok(())
    }
}
