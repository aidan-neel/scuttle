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

/// The beta track follows the newest published release, prerelease or not, that ships a
/// `latest.json`. GitHub lists releases newest first.
pub fn pick_beta_manifest(releases: &[GithubRelease]) -> Option<Manifest> {
    releases
        .iter()
        .filter(|release| !release.draft)
        .find_map(|release| {
            let asset = release.assets.iter().find(|a| a.name == MANIFEST_NAME)?;
            let release_url = (!release.html_url.is_empty()).then(|| release.html_url.clone());
            Some(Manifest {
                url: asset.browser_download_url.clone(),
                release_url,
            })
        })
}

/// Within one track only newer versions install. Switching tracks moves to the other track's
/// latest release whenever it differs, which can mean going back from a prerelease to stable.
pub fn should_install(current: &Version, remote: &Version, selected: Track) -> bool {
    let current_track = if current.pre.is_empty() {
        Track::Stable
    } else {
        Track::Beta
    };
    if current_track == selected {
        remote > current
    } else {
        remote != current
    }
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
    fn picks_the_newest_non_draft_release_with_a_manifest() {
        let releases = [
            release(true, "r/draft", &["latest.json"]),
            release(false, "r/v0.7.0-beta.1", &["Scuttle.dmg"]),
            release(false, "r/v0.6.0-beta.3", &["latest.json", "Scuttle.dmg"]),
            release(false, "r/v0.5.1", &["latest.json"]),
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
    fn installs_only_newer_versions_within_a_track() {
        assert!(should_install(
            &version("0.5.1"),
            &version("0.5.2"),
            Track::Stable
        ));
        assert!(!should_install(
            &version("0.5.1"),
            &version("0.5.1"),
            Track::Stable
        ));
        assert!(!should_install(
            &version("0.5.1"),
            &version("0.5.0"),
            Track::Stable
        ));
        assert!(should_install(
            &version("0.6.0-beta.1"),
            &version("0.6.0-beta.2"),
            Track::Beta
        ));
        assert!(!should_install(
            &version("0.6.0-beta.2"),
            &version("0.6.0-beta.1"),
            Track::Beta
        ));
    }

    #[test]
    fn switching_tracks_moves_to_any_different_release() {
        assert!(should_install(
            &version("0.6.0-beta.2"),
            &version("0.5.1"),
            Track::Stable
        ));
        assert!(should_install(
            &version("0.5.1-dev"),
            &version("0.5.1"),
            Track::Stable
        ));
        assert!(should_install(
            &version("0.5.1"),
            &version("0.6.0-beta.1"),
            Track::Beta
        ));
        assert!(!should_install(
            &version("0.5.1"),
            &version("0.5.1"),
            Track::Beta
        ));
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
