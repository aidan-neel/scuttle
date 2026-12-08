use serde::Serialize;

use crate::update_track::Track;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Idle,
    Checking,
    UpToDate,
    Available,
    Downloading,
    Ready,
    Applying,
    Unsupported,
    Error,
}

/// The `DesktopUpdateState` wire shape. Every build updates in place, so `canAutoUpdate` is
/// always true.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    pub status: Status,
    pub current_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    pub channel: Track,
    pub can_auto_update: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<String>,
}

pub struct Release {
    pub version: String,
    pub notes: Option<String>,
    pub url: String,
}

impl UpdateState {
    pub fn idle(current_version: &str, channel: Track) -> Self {
        Self {
            status: Status::Idle,
            current_version: current_version.to_owned(),
            latest_version: None,
            channel,
            can_auto_update: true,
            progress: None,
            release_url: None,
            release_notes: None,
            message: None,
            checked_at: None,
        }
    }

    pub fn unsupported(current_version: &str, channel: Track, message: &str) -> Self {
        Self {
            status: Status::Unsupported,
            current_version: current_version.to_owned(),
            latest_version: None,
            channel,
            can_auto_update: false,
            progress: None,
            release_url: None,
            release_notes: None,
            message: Some(message.to_owned()),
            checked_at: None,
        }
    }

    pub const fn is_unsupported(&self) -> bool {
        matches!(self.status, Status::Unsupported)
    }

    /// Checking, downloading, a downloaded update, or an install in progress.
    pub const fn is_busy(&self) -> bool {
        matches!(
            self.status,
            Status::Checking | Status::Downloading | Status::Ready | Status::Applying
        )
    }

    /// Bytes are moving or the installer runs; the track cannot change under them.
    pub const fn is_transferring(&self) -> bool {
        matches!(self.status, Status::Downloading | Status::Applying)
    }

    fn with_status(&self, status: Status) -> Self {
        Self {
            status,
            progress: None,
            message: None,
            ..self.clone()
        }
    }

    pub fn checking(&self) -> Self {
        self.with_status(Status::Checking)
    }

    pub fn up_to_date(&self, checked_at: String) -> Self {
        Self {
            latest_version: Some(self.current_version.clone()),
            release_url: None,
            release_notes: None,
            checked_at: Some(checked_at),
            ..self.with_status(Status::UpToDate)
        }
    }

    pub fn available(&self, release: Release, checked_at: String) -> Self {
        Self {
            latest_version: Some(release.version),
            release_url: Some(release.url),
            release_notes: release.notes,
            checked_at: Some(checked_at),
            ..self.with_status(Status::Available)
        }
    }

    pub fn downloading(&self, downloaded: u64, total: Option<u64>) -> Self {
        Self {
            progress: Some(percent(downloaded, total)),
            ..self.with_status(Status::Downloading)
        }
    }

    pub fn ready(&self) -> Self {
        Self {
            progress: Some(100),
            ..self.with_status(Status::Ready)
        }
    }

    pub fn applying(&self) -> Self {
        self.with_status(Status::Applying)
    }

    pub fn failed(&self, message: String) -> Self {
        Self {
            message: Some(message),
            ..self.with_status(Status::Error)
        }
    }

    pub fn on_track(&self, channel: Track) -> Self {
        Self::idle(&self.current_version, channel)
    }
}

/// Whole-number download progress in `0..=100`; zero while the size is unknown.
pub fn percent(downloaded: u64, total: Option<u64>) -> u8 {
    let Some(total) = total.filter(|total| *total > 0) else {
        return 0;
    };

    u8::try_from(downloaded.min(total).saturating_mul(100) / total).unwrap_or(100)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn idle() -> UpdateState {
        UpdateState::idle("0.5.1", Track::Stable)
    }

    #[test]
    fn serializes_the_contract_shape_without_absent_fields() {
        let json = serde_json::to_value(idle()).unwrap_or_default();

        assert_eq!(
            json,
            json!({ "status": "idle", "currentVersion": "0.5.1", "channel": "stable", "canAutoUpdate": true })
        );
    }

    #[test]
    fn walks_check_download_and_apply() {
        let available = idle().checking().available(
            Release {
                version: "0.5.2".into(),
                notes: Some("Fixes".into()),
                url: "https://example.test/v0.5.2".into(),
            },
            "2026-01-01T00:00:00Z".into(),
        );
        let downloading = available.downloading(512, Some(1024));
        let ready = downloading.ready();
        let json = serde_json::to_value(&downloading).unwrap_or_default();

        assert_eq!(available.status, Status::Available);
        assert_eq!(available.latest_version.as_deref(), Some("0.5.2"));
        assert_eq!(json["status"], "downloading");
        assert_eq!(json["progress"], 50);
        assert_eq!(json["latestVersion"], "0.5.2");
        assert_eq!((ready.status, ready.progress), (Status::Ready, Some(100)));
        assert_eq!(ready.applying().progress, None);
        assert!(ready.is_busy());
        assert!(!ready.is_transferring());
        assert!(downloading.is_transferring());
    }

    #[test]
    fn an_error_keeps_the_release_but_drops_progress() {
        let failed = idle().downloading(1, Some(2)).failed("Disk full".into());
        let json = serde_json::to_value(&failed).unwrap_or_default();

        assert_eq!(json["status"], "error");
        assert_eq!(json["message"], "Disk full");
        assert!(json.get("progress").is_none());
        assert!(!failed.is_busy());
    }

    #[test]
    fn up_to_date_reports_the_current_version_as_latest() {
        let state = idle().checking().up_to_date("now".into());

        assert_eq!(state.status, Status::UpToDate);
        assert_eq!(state.latest_version.as_deref(), Some("0.5.1"));
        assert_eq!(state.checked_at.as_deref(), Some("now"));
    }

    #[test]
    fn switching_tracks_resets_to_idle_on_the_new_channel() {
        let state = idle().failed("x".into()).on_track(Track::Beta);

        assert_eq!(state, UpdateState::idle("0.5.1", Track::Beta));
    }

    #[test]
    fn clamps_progress_into_range() {
        assert_eq!(percent(0, None), 0);
        assert_eq!(percent(10, Some(0)), 0);
        assert_eq!(percent(3, Some(4)), 75);
        assert_eq!(percent(9, Some(4)), 100);
    }
}
