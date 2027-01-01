use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;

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
