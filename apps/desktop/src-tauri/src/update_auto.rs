use serde::Deserialize;

use crate::update_state::Status;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoInstallStatus {
    pub install_requested: bool,
    pub busy: bool,
    pub auto_update: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AutoAction {
    None,
    Check,
    Download,
    Apply,
}

pub fn auto_update_enabled(raw: Option<&str>) -> bool {
    let Some(value) = raw else {
        return true;
    };

    !matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "0" | "false" | "off" | "no"
    )
}

/// Decides what the desktop updater should do on a background poll tick.
///
/// An explicit remote or local "Update all" request (`install_requested`) forces a check if the
/// updater has not seen the release yet, downloads it, and applies as soon as no turns are active.
/// Background auto-updates pre-download immediately and apply once the app is both idle and
/// hidden or unfocused so an active typing session is never interrupted.
pub const fn decide_auto_action(
    state: Status,
    status: AutoInstallStatus,
    window_active: bool,
) -> AutoAction {
    if status.install_requested {
        return match state {
            Status::Idle | Status::UpToDate | Status::Error => AutoAction::Check,
            Status::Available => AutoAction::Download,
            Status::Ready if !status.busy => AutoAction::Apply,
            _ => AutoAction::None,
        };
    }

    if !status.auto_update {
        return AutoAction::None;
    }

    match state {
        Status::Available => AutoAction::Download,
        Status::Ready if !status.busy && !window_active => AutoAction::Apply,
        _ => AutoAction::None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(install_requested: bool, busy: bool, auto_update: bool) -> AutoInstallStatus {
        AutoInstallStatus {
            install_requested,
            busy,
            auto_update,
        }
    }

    #[test]
    fn explicit_request_forces_check_downloads_and_applies_when_idle() {
        let req_idle = status(true, false, false);
        let req_busy = status(true, true, false);

        assert_eq!(
            decide_auto_action(Status::UpToDate, req_idle, true),
            AutoAction::Check
        );
        assert_eq!(
            decide_auto_action(Status::Idle, req_idle, true),
            AutoAction::Check
        );
        assert_eq!(
            decide_auto_action(Status::Available, req_busy, true),
            AutoAction::Download
        );
        assert_eq!(
            decide_auto_action(Status::Ready, req_busy, true),
            AutoAction::None
        );
        assert_eq!(
            decide_auto_action(Status::Ready, req_idle, true),
            AutoAction::Apply
        );
    }

    #[test]
    fn background_auto_update_downloads_immediately_and_applies_only_when_idle_and_unfocused() {
        let auto_idle = status(false, false, true);
        let auto_busy = status(false, true, true);

        assert_eq!(
            decide_auto_action(Status::Available, auto_busy, true),
            AutoAction::Download
        );
        assert_eq!(
            decide_auto_action(Status::Ready, auto_idle, true),
            AutoAction::None
        );
        assert_eq!(
            decide_auto_action(Status::Ready, auto_busy, false),
            AutoAction::None
        );
        assert_eq!(
            decide_auto_action(Status::Ready, auto_idle, false),
            AutoAction::Apply
        );
    }

    #[test]
    fn does_nothing_when_neither_requested_nor_auto_update_enabled() {
        let off = status(false, false, false);

        for state in [
            Status::Idle,
            Status::UpToDate,
            Status::Available,
            Status::Ready,
        ] {
            assert_eq!(decide_auto_action(state, off, false), AutoAction::None);
        }
    }

    #[test]
    fn disables_auto_update_only_for_explicit_opt_out_values() {
        assert!(auto_update_enabled(None));
        assert!(auto_update_enabled(Some("")));
        assert!(auto_update_enabled(Some("1")));
        assert!(auto_update_enabled(Some("true")));
        assert!(!auto_update_enabled(Some("0")));
        assert!(!auto_update_enabled(Some("false")));
        assert!(!auto_update_enabled(Some("OFF")));
        assert!(!auto_update_enabled(Some(" no ")));
    }
}
