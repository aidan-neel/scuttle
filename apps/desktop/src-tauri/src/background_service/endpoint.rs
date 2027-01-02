use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;

#[cfg(windows)]
use super::relay_process::RelayProcess;
use crate::health::{self, Probe};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint {
    pub url: String,
    db_path: PathBuf,
    pid: u32,
    pub instance: String,
    pub token: Option<String>,
}

impl Endpoint {
    pub fn read(path: &Path, db: &Path) -> Option<Self> {
        let file = File::open(path).ok()?.take(16384);
        let endpoint: Self = serde_json::from_reader(file).ok()?;
        let port = endpoint
            .url
            .strip_prefix("http://127.0.0.1:")?
            .parse::<u16>()
            .ok()?;
        (port > 0
            && endpoint.url == format!("http://127.0.0.1:{port}")
            && endpoint.db_path == db
            && endpoint.pid > 0
            && !endpoint.instance.is_empty())
        .then_some(endpoint)
    }

    pub async fn healthy(&self, client: &reqwest::Client) -> bool {
        let limit = Duration::from_secs(1);
        health::probe(client, &self.url, Some(&self.instance), limit).await == Probe::Healthy
    }

    /// Ends the process that published this endpoint, if it still serves it and runs `program`.
    /// Returns `Ok` only once that process has exited.
    #[cfg(windows)]
    pub async fn terminate(&self, client: &reqwest::Client, program: &Path) -> Result<(), String> {
        let Some(process) = RelayProcess::open(self.pid)? else {
            return Ok(());
        };
        let verified = if self.healthy(client).await {
            process.require_program(program)
        } else {
            Err(process.failure(&"it no longer answers as the background service."))
        };

        tokio::task::spawn_blocking(move || {
            if process.exits_within(0)? {
                return Ok(());
            }
            verified?;
            process.terminate()
        })
        .await
        .map_err(|error| format!("Could not stop the background service: {error}"))?
    }

    /// Removes the published file unless another relay has replaced it. Hold the supervisor lock,
    /// so that no relay can publish between the check and the removal.
    #[cfg(windows)]
    pub fn withdraw(&self, path: &Path) -> Result<(), String> {
        let current = Self::read(path, &self.db_path);
        if current.is_none_or(|endpoint| endpoint.instance != self.instance) {
            return Ok(());
        }

        std::fs::remove_file(path)
            .map_err(|error| format!("Cannot remove {}: {error}", path.display()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    #[test]
    fn only_accepts_a_canonical_loopback_origin_for_the_same_database() -> std::io::Result<()> {
        let path = scratch_dir("endpoint");
        let db = Path::new("/data/state.sqlite");
        for url in [
            "http://127.0.0.1:4312",
            "http://127.0.0.1:0",
            "http://127.0.0.1:2@evil",
            "http://127.0.0.1:3/",
            "https://localhost:1234",
        ] {
            let body = serde_json::json!({"url":url,"dbPath":db,"pid":5,"instance":"server"});
            std::fs::write(&path, body.to_string())?;
            assert_eq!(
                Endpoint::read(&path, db).is_some(),
                url == "http://127.0.0.1:4312"
            );
            assert!(Endpoint::read(&path, Path::new("/another")).is_none());
        }
        std::fs::write(&path, "{}")?;
        assert!(Endpoint::read(&path, db).is_none());
        std::fs::remove_file(path)
    }
}
