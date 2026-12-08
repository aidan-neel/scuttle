use std::fs;
use std::path::Path;

use semver::Version;
use serde::{Deserialize, Serialize};

pub const DEFAULT_REPO: &str = "aidan-neel/scuttle";
const FILE_NAME: &str = "update-track.json";
const MANIFEST_NAME: &str = "latest.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Track {
    Stable,
    Beta,
}

impl Track {
    /// The track a build belongs to: prereleases such as `0.6.0-beta.1` are beta builds.
    pub fn of_version(version: &str) -> Self {
        if version.contains('-') {
            Self::Beta
        } else {
            Self::Stable
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
struct SavedTrack {
    track: Track,
}

pub fn read_track(dir: &Path, current_version: &str) -> Track {
    fs::read_to_string(dir.join(FILE_NAME))
        .ok()
        .and_then(|text| serde_json::from_str::<SavedTrack>(&text).ok())
        .map_or_else(|| Track::of_version(current_version), |saved| saved.track)
}

pub fn write_track(dir: &Path, track: Track) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;

    fs::write(
        dir.join(FILE_NAME),
        serde_json::to_vec(&SavedTrack { track })?,
    )
}

pub fn stable_manifest_url(repo: &str) -> String {
    format!("https://github.com/{repo}/releases/latest/download/{MANIFEST_NAME}")
}

pub fn releases_api_url(repo: &str) -> String {
    format!("https://api.github.com/repos/{repo}/releases?per_page=15")
}

pub fn release_page_url(repo: &str, version: &str) -> String {
    format!("https://github.com/{repo}/releases/tag/v{version}")
}

/// Accepts `owner/name` and nothing else, so an override cannot point the updater elsewhere.
pub fn sanitize_repo(raw: Option<&str>) -> String {
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    match raw.map(str::trim).and_then(|repo| repo.split_once('/')) {
        Some((owner, name)) if valid(owner) && valid(name) => format!("{owner}/{name}"),
        _ => DEFAULT_REPO.to_owned(),
    }
}

#[derive(Debug, Deserialize)]
pub struct GithubRelease {
    #[serde(default)]
    pub tag_name: String,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub html_url: String,
    #[serde(default)]
    pub assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
pub struct GithubAsset {
    pub name: String,
    pub browser_download_url: String,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Manifest {
    pub url: String,
    pub release_url: Option<String>,
}

/// The beta track follows the highest-versioned published release, prerelease or not, that
/// ships a `latest.json`. Version order, not publish order, so a hotfix on an older line never
/// takes over the feed.
pub fn pick_beta_manifest(releases: &[GithubRelease]) -> Option<Manifest> {
    releases
        .iter()
        .filter(|release| !release.draft)
        .filter_map(|release| {
            let version = Version::parse(release.tag_name.trim_start_matches('v')).ok()?;
            let asset = release.assets.iter().find(|a| a.name == MANIFEST_NAME)?;
            let release_url = (!release.html_url.is_empty()).then(|| release.html_url.clone());
            let manifest = Manifest {
                url: asset.browser_download_url.clone(),
                release_url,
            };
            Some((version, manifest))
        })
        .max_by(|(a, _), (b, _)| a.cmp(b))
        .map(|(_, manifest)| manifest)
}

/// Only newer versions install, on either track. A newer build may have migrated the database
/// past what an older one reads, so moving from beta to stable waits for a newer stable.
pub fn should_install(current: &Version, remote: &Version) -> bool {
    remote > current
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    fn version(text: &str) -> Version {
        Version::parse(text).unwrap_or_else(|_| Version::new(0, 0, 0))
    }

    fn release(draft: bool, url: &str, assets: &[&str]) -> GithubRelease {
        GithubRelease {
            tag_name: url.rsplit('/').next().unwrap_or_default().into(),
            draft,
            html_url: url.into(),
            assets: assets
                .iter()
                .map(|name| GithubAsset {
                    name: (*name).into(),
                    browser_download_url: format!("{url}/{name}"),
                })
                .collect(),
        }
    }

    #[test]
    fn defaults_the_track_from_the_running_version() -> std::io::Result<()> {
        let dir = scratch_dir("track");

        assert_eq!(read_track(&dir, "0.5.1"), Track::Stable);
        assert_eq!(read_track(&dir, "0.6.0-beta.2"), Track::Beta);
        write_track(&dir, Track::Beta)?;
        assert_eq!(read_track(&dir, "0.5.1"), Track::Beta);
        let _ = fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn picks_the_highest_versioned_non_draft_release_with_a_manifest() {
        let releases = [
            release(true, "r/v0.9.0", &["latest.json"]),
            release(false, "r/v0.5.2", &["latest.json"]),
            release(false, "r/v0.7.0-beta.1", &["Scuttle.dmg"]),
            release(false, "r/v0.6.0-beta.3", &["latest.json", "Scuttle.dmg"]),
            release(false, "r/nightly", &["latest.json"]),
            release(false, "r/v0.6.0-beta.2", &["latest.json"]),
        ];

        assert_eq!(
            pick_beta_manifest(&releases),
            Some(Manifest {
                url: "r/v0.6.0-beta.3/latest.json".into(),
                release_url: Some("r/v0.6.0-beta.3".into()),
            })
        );
        assert_eq!(pick_beta_manifest(&[]), None);
    }

    #[test]
    fn installs_only_newer_versions() {
        let cases = [
            ("0.5.1", "0.5.2", true),
            ("0.5.1", "0.5.1", false),
            ("0.5.1", "0.5.0", false),
            ("0.6.0-beta.1", "0.6.0-beta.2", true),
            ("0.6.0-beta.2", "0.6.0-beta.1", false),
            ("0.5.1-dev", "0.5.1", true),
            ("0.5.1", "0.6.0-beta.1", true),
            ("0.6.0-beta.2", "0.6.0", true),
        ];

        for (current, remote, expected) in cases {
            let installs = should_install(&version(current), &version(remote));
            assert_eq!(installs, expected, "{current} -> {remote}");
        }
    }

    #[test]
    fn never_downgrades_a_beta_build_when_switching_to_stable() {
        assert!(!should_install(&version("0.6.0-beta.2"), &version("0.5.1")));
    }

    #[test]
    fn only_accepts_owner_slash_name_repo_overrides() {
        assert_eq!(sanitize_repo(Some("me/fork")), "me/fork");
        assert_eq!(sanitize_repo(Some("evil.com/x/y")), DEFAULT_REPO);
        assert_eq!(sanitize_repo(Some("")), DEFAULT_REPO);
        assert_eq!(sanitize_repo(None), DEFAULT_REPO);
    }

    #[test]
    fn builds_github_urls_for_the_repo() {
        assert_eq!(
            stable_manifest_url("o/n"),
            "https://github.com/o/n/releases/latest/download/latest.json"
        );
        assert_eq!(
            release_page_url("o/n", "1.2.3"),
            "https://github.com/o/n/releases/tag/v1.2.3"
        );
    }
}
