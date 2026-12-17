use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

const MANIFEST: &str = "self-dev-runtime.json";
const ROLLBACK: &str = "self-dev-last-rollback.json";
const BUILDS: &str = "self-dev/builds";

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfDevOverride {
    pub generation_id: String,
    pub server_script: PathBuf,
    pub web_dist_dir: Option<PathBuf>,
    pub pending_verification: bool,
}

fn read_manifest(data_dir: &Path) -> Option<SelfDevOverride> {
    let path = data_dir.join(MANIFEST);
    let metadata = path.symlink_metadata().ok()?;
    if !metadata.is_file() || metadata.len() > 65_536 {
        return None;
    }

    let file = fs::File::open(path).ok()?.take(65_536);
    serde_json::from_reader(file).ok()
}

fn inside(root: &Path, path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }

    let resolved = path.canonicalize().ok()?;
    (resolved != root && resolved.starts_with(root)).then_some(resolved)
}

pub fn read_active_override(data_dir: &Path) -> Option<SelfDevOverride> {
    let mut config = read_manifest(data_dir)?;
    if config.generation_id.trim().is_empty() || config.generation_id.contains('\0') {
        return None;
    }

    let builds = data_dir.canonicalize().ok()?.join(BUILDS);
    if builds.canonicalize().ok()? != builds {
        return None;
    }

    config.server_script = inside(&builds, &config.server_script)?;
    if !config.server_script.is_file() {
        return None;
    }

    if let Some(web) = &config.web_dist_dir {
        let web = inside(&builds, web)?;
        if !web.is_dir() || !inside(&web, &web.join("index.html"))?.is_file() {
            return None;
        }
        config.web_dist_dir = Some(web);
    }

    Some(config)
}

fn replace_json(path: &Path, value: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec(value)?;
    let staged = path.with_extension(format!(
        "{}.tmp",
        OffsetDateTime::now_utc().unix_timestamp_nanos()
    ));
    let mut file = fs::File::create_new(&staged)?;
    let written = file.write_all(&bytes);
    drop(file);

    let result = written.and_then(|()| fs::rename(&staged, path));
    if result.is_err() {
        let _ = fs::remove_file(staged);
    }

    result
}

pub fn mark_verified(data_dir: &Path, generation_id: &str) -> Result<(), String> {
    let Some(mut config) = read_manifest(data_dir) else {
        return Ok(());
    };
    if config.generation_id != generation_id || !config.pending_verification {
        return Ok(());
    }

    config.pending_verification = false;
    replace_json(&data_dir.join(MANIFEST), &config)
        .map_err(|error| format!("Could not save the verified self-development build: {error}"))
}

pub fn clear_override(data_dir: &Path, reason: Option<&str>) -> bool {
    let generation = read_manifest(data_dir).map(|config| config.generation_id);
    if fs::remove_file(data_dir.join(MANIFEST)).is_err() {
        return false;
    }

    if let Some(reason) = reason {
        let marker = json!({
            "generationId": generation,
            "reason": reason,
            "rolledBackAt": OffsetDateTime::now_utc().format(&Rfc3339).ok(),
        });
        let _ = replace_json(&data_dir.join(ROLLBACK), &marker);
    }

    true
}

#[cfg(test)]
pub(crate) fn stage_test_build(data: &Path) -> io::Result<SelfDevOverride> {
    let build = data.join(BUILDS).join("candidate");
    let web = build.join("web");
    fs::create_dir_all(&web)?;
    fs::write(web.join("index.html"), "candidate")?;
    fs::write(build.join("server.mjs"), "")?;

    let config = SelfDevOverride {
        generation_id: "candidate".into(),
        server_script: build.join("server.mjs"),
        web_dist_dir: Some(web),
        pending_verification: true,
    };
    replace_json(&data.join(MANIFEST), &config)?;

    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    #[test]
    fn accepts_a_build_with_or_without_web_assets() -> io::Result<()> {
        let data = scratch_dir("self-dev-valid");
        let mut config = stage_test_build(&data)?;
        let active =
            read_active_override(&data).ok_or_else(|| io::Error::other("missing build"))?;
        assert_eq!(active.server_script, config.server_script.canonicalize()?);
        assert_eq!(
            active.web_dist_dir,
            Some(config.server_script.with_file_name("web").canonicalize()?)
        );

        config.web_dist_dir = None;
        replace_json(&data.join(MANIFEST), &config)?;
        assert!(read_active_override(&data).is_some_and(|c| c.web_dist_dir.is_none()));
        fs::remove_dir_all(data)
    }

    #[test]
    fn rejects_missing_malformed_and_blank_generations() -> io::Result<()> {
        let data = scratch_dir("self-dev-invalid");
        assert!(read_active_override(&data).is_none());

        let mut config = stage_test_build(&data)?;
        config.generation_id = " ".into();
        replace_json(&data.join(MANIFEST), &config)?;
        assert!(read_active_override(&data).is_none());

        fs::write(data.join(MANIFEST), "{")?;
        assert!(read_active_override(&data).is_none());
        fs::remove_dir_all(data)
    }

    #[test]
    fn rejects_traversal_sibling_directories_and_the_build_root() -> io::Result<()> {
        let data = scratch_dir("self-dev-traversal");
        let mut config = stage_test_build(&data)?;
        let outside = data.join("self-dev/builds-other");
        fs::create_dir_all(&outside)?;
        fs::write(outside.join("index.html"), "")?;
        fs::write(outside.join("server.mjs"), "")?;

        let builds = data.join(BUILDS);
        fs::write(builds.join("index.html"), "")?;
        for web in [outside, builds.clone()] {
            config.web_dist_dir = Some(web);
            replace_json(&data.join(MANIFEST), &config)?;
            assert!(read_active_override(&data).is_none());
        }

        config.web_dist_dir = None;
        config.server_script = builds.join("../builds-other/server.mjs");
        replace_json(&data.join(MANIFEST), &config)?;
        assert!(read_active_override(&data).is_none());
        fs::remove_dir_all(data)
    }

    #[test]
    fn rejects_missing_index_missing_script_and_directory_as_script() -> io::Result<()> {
        let data = scratch_dir("self-dev-missing");
        let mut config = stage_test_build(&data)?;
        fs::remove_file(config.server_script.with_file_name("web/index.html"))?;
        assert!(read_active_override(&data).is_none());

        config.web_dist_dir = None;
        replace_json(&data.join(MANIFEST), &config)?;
        fs::remove_file(&config.server_script)?;
        assert!(read_active_override(&data).is_none());
        fs::create_dir(&config.server_script)?;
        assert!(read_active_override(&data).is_none());
        fs::remove_dir_all(data)
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_to_files_outside_the_builds() -> io::Result<()> {
        let data = scratch_dir("self-dev-link");
        let config = stage_test_build(&data)?;
        for path in [
            config.server_script.with_file_name("web/index.html"),
            config.server_script,
        ] {
            fs::remove_file(&path)?;
            std::os::unix::fs::symlink(data.join(MANIFEST), &path)?;
            assert!(read_active_override(&data).is_none());
            fs::remove_file(&path)?;
            fs::write(path, "")?;
        }
        fs::remove_dir_all(data)
    }

    #[test]
    fn verifies_only_the_matching_generation() -> Result<(), Box<dyn std::error::Error>> {
        let data = scratch_dir("self-dev-verify");
        let config = stage_test_build(&data)?;
        mark_verified(&data, "previous")?;
        assert!(read_active_override(&data).is_some_and(|c| c.pending_verification));
        mark_verified(&data, &config.generation_id)?;
        assert!(read_active_override(&data).is_some_and(|c| !c.pending_verification));
        fs::remove_dir_all(data)?;
        Ok(())
    }

    #[test]
    fn records_only_rollbacks_that_removed_a_manifest_with_a_reason() -> io::Result<()> {
        let data = scratch_dir("self-dev-clear");
        stage_test_build(&data)?;
        assert!(clear_override(&data, None));
        assert!(!clear_override(&data, Some("already removed")));
        assert!(!data.join(ROLLBACK).exists());

        stage_test_build(&data)?;
        assert!(clear_override(&data, Some("failed to start")));
        assert!(!data.join(MANIFEST).exists());
        let marker: serde_json::Value = serde_json::from_slice(&fs::read(data.join(ROLLBACK))?)?;
        assert_eq!(marker["generationId"], "candidate");
        assert_eq!(marker["reason"], "failed to start");
        assert!(
            marker["rolledBackAt"]
                .as_str()
                .is_some_and(|s| s.ends_with('Z'))
        );
        fs::remove_dir_all(data)
    }
}
