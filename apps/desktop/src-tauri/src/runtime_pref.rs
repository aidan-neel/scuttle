use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::wsl::WslDistro;

const FILE_NAME: &str = "desktop-runtime.json";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BackendMode {
    #[default]
    Local,
    Wsl,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeState {
    pub mode: BackendMode,
    pub active_mode: BackendMode,
    pub preferred_wsl_distro: Option<String>,
    pub active_wsl_distro: Option<String>,
    pub available_distros: Vec<WslDistro>,
    pub wsl_available: bool,
    pub switching: bool,
    pub error: Option<String>,
    pub preference_chosen: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preference {
    pub mode: BackendMode,
    #[serde(default)]
    pub wsl_distro: Option<String>,
}

/// What decides the backend at launch, read once from the environment, disk, and build.
#[derive(Clone, Debug, Default)]
pub struct ModeInputs {
    pub is_windows: bool,
    pub env_mode: Option<String>,
    pub env_distro: Option<String>,
    pub saved: Option<Preference>,
    pub build_distro: Option<String>,
}

fn non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

pub fn read_preference(dir: &Path) -> Option<Preference> {
    let text = fs::read_to_string(dir.join(FILE_NAME)).ok()?;
    let parsed: Preference = serde_json::from_str(&text).ok()?;

    Some(Preference {
        mode: parsed.mode,
        wsl_distro: non_empty(parsed.wsl_distro.as_deref()),
    })
}

pub fn write_preference(dir: &Path, preference: &Preference) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;

    fs::write(dir.join(FILE_NAME), serde_json::to_vec_pretty(preference)?)
}

pub fn pick_default_distro(distros: &[WslDistro]) -> Option<String> {
    distros
        .iter()
        .find(|d| d.is_default)
        .or_else(|| distros.first())
        .map(|d| d.name.clone())
}

impl ModeInputs {
    fn env_mode(&self) -> Option<BackendMode> {
        match non_empty(self.env_mode.as_deref())?
            .to_ascii_lowercase()
            .as_str()
        {
            "local" => Some(BackendMode::Local),
            "wsl" => Some(BackendMode::Wsl),
            _ => None,
        }
    }

    /// The state before the first launch. The choice counts as made once it is saved or forced
    /// with `SCUTTLE_RUNTIME_MODE`, so a clean first run on Windows can ask for it.
    pub fn initial_state(&self) -> RuntimeState {
        RuntimeState {
            preference_chosen: self.saved.is_some() || self.env_mode().is_some(),
            ..RuntimeState::default()
        }
    }

    /// True when [`Self::resolve`] picks the local backend whatever WSL distros exist, so the
    /// local server can start before `wsl.exe -l -v` answers.
    pub fn starts_local_without_distros(&self) -> bool {
        if !self.is_windows {
            return true;
        }
        if let Some(mode) = self.env_mode() {
            return mode == BackendMode::Local;
        }
        if let Some(saved) = &self.saved {
            return saved.mode == BackendMode::Local;
        }

        non_empty(self.build_distro.as_deref()).is_none()
    }

    /// Priority: `SCUTTLE_RUNTIME_MODE`, then the saved preference, then the build default, then local.
    pub fn resolve(&self, distros: &[WslDistro]) -> Preference {
        if !self.is_windows {
            return Preference {
                mode: BackendMode::Local,
                wsl_distro: None,
            };
        }

        let env_distro = non_empty(self.env_distro.as_deref());
        let saved_distro = self.saved.as_ref().and_then(|s| s.wsl_distro.clone());
        let build_distro = non_empty(self.build_distro.as_deref());
        let default_distro = pick_default_distro(distros);
        let fallback = env_distro
            .clone()
            .or_else(|| saved_distro.clone())
            .or_else(|| default_distro.clone());
        let preference = |mode, wsl_distro| Preference { mode, wsl_distro };

        match (self.env_mode(), &self.saved) {
            (Some(BackendMode::Local), _) => preference(BackendMode::Local, fallback),
            (Some(BackendMode::Wsl), _) => {
                let distro = env_distro
                    .or(saved_distro)
                    .or(build_distro)
                    .or(default_distro);
                preference(BackendMode::Wsl, distro)
            }
            (None, Some(saved)) => preference(saved.mode, fallback),
            (None, None) => match build_distro {
                Some(build) if distros.iter().any(|d| d.name == build) => {
                    preference(BackendMode::Wsl, env_distro.or(Some(build)))
                }
                _ => preference(BackendMode::Local, env_distro.or(default_distro)),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    fn distro(name: &str, is_default: bool) -> WslDistro {
        WslDistro {
            name: name.into(),
            is_default,
            state: "Running".into(),
            version: 2,
        }
    }

    fn windows() -> ModeInputs {
        ModeInputs {
            is_windows: true,
            ..ModeInputs::default()
        }
    }

    #[test]
    fn always_runs_locally_off_windows() {
        let inputs = ModeInputs {
            env_mode: Some("wsl".into()),
            ..ModeInputs::default()
        };

        assert_eq!(
            inputs.resolve(&[distro("Ubuntu", true)]).mode,
            BackendMode::Local
        );
        assert!(inputs.starts_local_without_distros());
    }

    #[test]
    fn env_mode_beats_the_saved_preference() {
        let inputs = ModeInputs {
            env_mode: Some(" WSL ".into()),
            saved: Some(Preference {
                mode: BackendMode::Local,
                wsl_distro: Some("Debian".into()),
            }),
            ..windows()
        };

        assert_eq!(
            inputs.resolve(&[distro("Ubuntu", true)]),
            Preference {
                mode: BackendMode::Wsl,
                wsl_distro: Some("Debian".into())
            }
        );
        assert!(!inputs.starts_local_without_distros());
    }

    #[test]
    fn saved_preference_beats_the_build_default() {
        let inputs = ModeInputs {
            saved: Some(Preference {
                mode: BackendMode::Local,
                wsl_distro: None,
            }),
            build_distro: Some("Ubuntu".into()),
            ..windows()
        };

        assert_eq!(
            inputs.resolve(&[distro("Ubuntu", true)]),
            Preference {
                mode: BackendMode::Local,
                wsl_distro: Some("Ubuntu".into())
            }
        );
        assert!(inputs.starts_local_without_distros());
    }

    #[test]
    fn build_default_applies_only_when_that_distro_exists() {
        let inputs = ModeInputs {
            build_distro: Some("Ubuntu".into()),
            ..windows()
        };

        assert_eq!(
            inputs.resolve(&[distro("Ubuntu", false)]).mode,
            BackendMode::Wsl
        );
        assert_eq!(
            inputs.resolve(&[distro("Debian", true)]).mode,
            BackendMode::Local
        );
        assert!(!inputs.starts_local_without_distros());
    }

    #[test]
    fn defaults_to_local_and_remembers_the_default_distro() {
        assert_eq!(
            windows().resolve(&[distro("Debian", false), distro("Ubuntu", true)]),
            Preference {
                mode: BackendMode::Local,
                wsl_distro: Some("Ubuntu".into())
            }
        );
    }

    #[test]
    fn round_trips_the_preference_file_and_drops_blank_distros() -> std::io::Result<()> {
        let dir = scratch_dir("runtime-pref");
        write_preference(
            &dir,
            &Preference {
                mode: BackendMode::Wsl,
                wsl_distro: Some("  ".into()),
            },
        )?;

        assert_eq!(
            read_preference(&dir),
            Some(Preference {
                mode: BackendMode::Wsl,
                wsl_distro: None
            })
        );
        fs::write(dir.join(FILE_NAME), r#"{"mode":"cloud"}"#)?;
        assert_eq!(read_preference(&dir), None);
        let _ = fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn counts_the_choice_as_made_once_saved_or_forced_by_the_environment() {
        let saved = ModeInputs {
            saved: Some(Preference {
                mode: BackendMode::Local,
                wsl_distro: None,
            }),
            ..windows()
        };
        let forced = ModeInputs {
            env_mode: Some("wsl".into()),
            ..windows()
        };
        let unknown_env = ModeInputs {
            env_mode: Some("cloud".into()),
            ..windows()
        };

        assert!(!windows().initial_state().preference_chosen);
        assert!(saved.initial_state().preference_chosen);
        assert!(forced.initial_state().preference_chosen);
        assert!(!unknown_env.initial_state().preference_chosen);
    }

    #[test]
    fn serializes_runtime_state_in_the_contract_shape() {
        let json = serde_json::to_value(RuntimeState::default()).unwrap_or_default();

        assert_eq!(json["activeMode"], "local");
        assert_eq!(json["preferredWslDistro"], serde_json::Value::Null);
        assert_eq!(json["availableDistros"], serde_json::json!([]));
        assert_eq!(json["preferenceChosen"], false);
    }
}
