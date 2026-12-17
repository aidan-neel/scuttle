use crate::runtime_pref::{BackendMode, ModeInputs, RuntimeState};
use crate::wsl::WslDistro;

/// `distros` is `None` when the launch did not wait for `wsl.exe -l -v`, so the listing that
/// `RuntimeController::refresh_distros` reports is left alone.
pub(super) struct Requested {
    pub(super) mode: BackendMode,
    pub(super) distro: Option<String>,
    pub(super) distros: Option<Vec<WslDistro>>,
    preserve_preference: bool,
}

impl Requested {
    pub(super) fn new(
        mode: BackendMode,
        distro: Option<String>,
        distros: Option<Vec<WslDistro>>,
    ) -> Self {
        Self {
            mode,
            distro,
            distros,
            preserve_preference: false,
        }
    }

    pub(super) fn restart(state: RuntimeState) -> Self {
        Self {
            mode: state.active_mode,
            distro: state.active_wsl_distro,
            distros: None,
            preserve_preference: true,
        }
    }

    /// A WSL request with a configured distro launches without `wsl.exe -l -v`; a removed
    /// distro fails the launch and takes the usual local fallback.
    pub(super) fn configured(inputs: &ModeInputs) -> Option<Self> {
        let desired = inputs.resolve(&[]);
        let distro = desired.wsl_distro.filter(|name| !name.trim().is_empty())?;

        (desired.mode == BackendMode::Wsl).then_some(Self::new(desired.mode, Some(distro), None))
    }

    pub(super) fn apply(&self, state: &mut RuntimeState) {
        state.switching = false;
        if self.preserve_preference {
            return;
        }

        state.mode = self.mode;
        if self.distro.is_some() || self.distros.is_some() {
            state.preferred_wsl_distro.clone_from(&self.distro);
        }
        if let Some(distros) = &self.distros {
            state.available_distros.clone_from(distros);
            state.wsl_available = !distros.is_empty();
        }
    }
}
