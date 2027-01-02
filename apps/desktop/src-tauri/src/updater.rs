use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use semver::Version;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, Url};
use tauri_plugin_updater::{Update, UpdaterExt};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use crate::log::DesktopLog;
use crate::runtime::RuntimeController;
use crate::update_auto::{AutoAction, AutoInstallStatus, decide_auto_action};
use crate::update_state::{Release, Status, UpdateState};
use crate::update_track::{
    GithubRelease, Manifest, Track, nightly_manifest_url, pick_beta_manifest, release_page_url,
    releases_api_url, should_install, stable_manifest_url, write_track,
};
use crate::window::MAIN_LABEL;

pub const EVENT: &str = "scuttle://update-state";
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(4);
const CHECK_INTERVAL: Duration = Duration::from_secs(30 * 60);
const AUTO_POLL_ACTIVE_INTERVAL: Duration = Duration::from_secs(30);
const AUTO_POLL_IDLE_INTERVAL: Duration = Duration::from_secs(2 * 60);
const AUTO_STATUS_TIMEOUT: Duration = Duration::from_secs(3);
const FORCED_CHECK_COOLDOWN: Duration = Duration::from_secs(3 * 60);
const APPLY_RETRY_COOLDOWN: Duration = Duration::from_secs(5 * 60);
const RELEASES_TIMEOUT: Duration = Duration::from_secs(15);
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);

struct Pending {
    update: Update,
    bytes: Option<Vec<u8>>,
}

pub struct UpdateController {
    app: AppHandle,
    repo: String,
    auto_update: bool,
    data_dir: PathBuf,
    http: reqwest::Client,
    loopback_http: reqwest::Client,
    log: DesktopLog,
    runtime: Option<Arc<RuntimeController>>,
    state: Mutex<UpdateState>,
    pending: tokio::sync::Mutex<Option<Pending>>,
    busy: tokio::sync::Mutex<()>,
}

fn now() -> String {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_default()
}

fn auto_poll_delay(state: &UpdateState) -> Duration {
    match state.status {
        Status::Available | Status::Ready | Status::Downloading | Status::Applying => {
            AUTO_POLL_ACTIVE_INTERVAL
        }
        _ => AUTO_POLL_IDLE_INTERVAL,
    }
}

impl UpdateController {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        app: AppHandle,
        repo: String,
        auto_update: bool,
        data_dir: PathBuf,
        http: reqwest::Client,
        loopback_http: reqwest::Client,
        log: DesktopLog,
        runtime: Option<Arc<RuntimeController>>,
        initial: UpdateState,
    ) -> Arc<Self> {
        Arc::new(Self {
            app,
            repo,
            auto_update,
            data_dir,
            http,
            loopback_http,
            log,
            runtime,
            state: Mutex::new(initial),
            pending: tokio::sync::Mutex::new(None),
            busy: tokio::sync::Mutex::new(()),
        })
    }

    pub fn state(&self) -> UpdateState {
        self.state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn set(&self, next: UpdateState) -> UpdateState {
        *self.state.lock().unwrap_or_else(PoisonError::into_inner) = next.clone();
        if let Err(error) = self.app.emit(EVENT, &next) {
            self.log
                .warn("update-emit-failed", &json!({ "error": error.to_string() }));
        }

        next
    }

    pub fn spawn_background_checks(self: &Arc<Self>) {
        let checker = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(FIRST_CHECK_DELAY).await;
            loop {
                let state = checker.check(true).await;
                if state.status == Status::Available && checker.auto_update {
                    let _ = checker.download().await;
                }
                tokio::time::sleep(CHECK_INTERVAL).await;
            }
        });

        let poller = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(AUTO_POLL_ACTIVE_INTERVAL).await;
            let mut last_forced_check: Option<Instant> = None;
            let mut last_failed_apply: Option<Instant> = None;
            loop {
                poller
                    .poll_auto_install(&mut last_forced_check, &mut last_failed_apply)
                    .await;
                let delay = auto_poll_delay(&poller.state());
                tokio::time::sleep(delay).await;
            }
        });
    }

    async fn fetch_auto_install_status(&self) -> Option<AutoInstallStatus> {
        let server = self.runtime.as_ref()?.server()?;
        let response = server
            .get(&self.loopback_http, "/api/updates/auto-install")
            .timeout(AUTO_STATUS_TIMEOUT)
            .send()
            .await
            .ok()?;
        if !response.status().is_success() {
            return None;
        }

        response.json::<AutoInstallStatus>().await.ok()
    }

    fn is_main_window_active(&self) -> bool {
        let Some(window) = self.app.get_webview_window(MAIN_LABEL) else {
            return false;
        };
        let visible = window.is_visible().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);

        visible && focused
    }

    async fn poll_auto_install(
        &self,
        last_forced_check: &mut Option<Instant>,
        last_failed_apply: &mut Option<Instant>,
    ) {
        let current = self.state();
        if current.is_unsupported() || current.is_transferring() {
            return;
        }
        let Some(mut status) = self.fetch_auto_install_status().await else {
            return;
        };
        status.auto_update = status.auto_update && self.auto_update;

        let action = decide_auto_action(current.status, status, self.is_main_window_active());
        match action {
            AutoAction::None => {}
            AutoAction::Check => {
                if last_forced_check.is_some_and(|at| at.elapsed() < FORCED_CHECK_COOLDOWN) {
                    return;
                }
                *last_forced_check = Some(Instant::now());
                let checked = self.check(true).await;
                if checked.status == Status::Available {
                    let _ = self.download().await;
                }
            }
            AutoAction::Download => {
                let _ = self.download().await;
            }
            AutoAction::Apply => {
                if last_failed_apply.is_some_and(|at| at.elapsed() < APPLY_RETRY_COOLDOWN) {
                    return;
                }
                let Some(mut fresh) = self.fetch_auto_install_status().await else {
                    return;
                };
                fresh.auto_update = fresh.auto_update && self.auto_update;
                if decide_auto_action(self.state().status, fresh, self.is_main_window_active())
                    != AutoAction::Apply
                {
                    return;
                }
                if self.apply().await.is_err() {
                    *last_failed_apply = Some(Instant::now());
                }
            }
        }
    }

    /// A background check yields to any running operation and keeps quiet on failure; a check
    /// the user asked for waits its turn and reports failures.
    pub async fn check(&self, background: bool) -> UpdateState {
        let _busy = if background {
            let Ok(busy) = self.busy.try_lock() else {
                return self.state();
            };
            busy
        } else {
            self.busy.lock().await
        };

        self.check_locked(background).await
    }

    async fn check_locked(&self, background: bool) -> UpdateState {
        let before = self.state();
        if before.is_busy() || before.is_unsupported() {
            return before;
        }
        if !background {
            self.set(before.checking());
        }

        let track = before.channel;
        let result = self.fetch(track).await;
        if self.state().channel != track {
            return self.state();
        }

        match result {
            Ok(Some((update, release))) => {
                let mut pending = self.pending.lock().await;
                let downloaded = pending.as_ref().is_some_and(|kept| {
                    kept.bytes.is_some() && kept.update.version == update.version
                });
                if !downloaded {
                    *pending = Some(Pending {
                        update,
                        bytes: None,
                    });
                }
                drop(pending);
                let available = self.state().available(release, now());
                self.set(if downloaded {
                    available.ready()
                } else {
                    available
                })
            }
            Ok(None) => {
                *self.pending.lock().await = None;
                self.set(self.state().up_to_date(now()))
            }
            Err(message) if background => {
                self.log
                    .warn("update-check-failed", &json!({ "error": message }));
                self.set(before)
            }
            Err(message) => self.set(self.state().failed(message)),
        }
    }

    async fn manifest(&self, track: Track) -> Manifest {
        let stable = Manifest {
            url: stable_manifest_url(&self.repo),
            release_url: None,
        };
        let newest = match track {
            Track::Stable => return stable,
            Track::Nightly => {
                return Manifest {
                    url: nightly_manifest_url(&self.repo),
                    release_url: None,
                };
            }
            Track::Beta => self.newest_release_manifest().await,
        };

        match newest {
            Ok(Some(manifest)) => manifest,
            Ok(None) => stable,
            Err(error) => {
                self.log
                    .warn("update-releases-failed", &json!({ "error": error }));
                stable
            }
        }
    }

    async fn newest_release_manifest(&self) -> Result<Option<Manifest>, String> {
        let response = self
            .http
            .get(releases_api_url(&self.repo))
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "Scuttle-Desktop")
            .timeout(RELEASES_TIMEOUT)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| error.to_string())?;
        let releases: Vec<GithubRelease> = response.json().await.map_err(|e| e.to_string())?;

        Ok(pick_beta_manifest(&releases))
    }

    async fn fetch(&self, track: Track) -> Result<Option<(Update, Release)>, String> {
        let manifest = self.manifest(track).await;
        let mut endpoints = vec![Url::parse(&manifest.url).map_err(|e| e.to_string())?];
        if track == Track::Nightly {
            // The updater moves on to the next endpoint when one fails, so Nightly follows Stable
            // while the rolling release has no manifest.
            let stable = stable_manifest_url(&self.repo);
            endpoints.push(Url::parse(&stable).map_err(|e| e.to_string())?);
        }
        let updater = self
            .app
            .updater_builder()
            .endpoints(endpoints)
            .map_err(|e| e.to_string())?
            .timeout(CHECK_TIMEOUT)
            .version_comparator(|current: Version, remote| {
                should_install(&current, &remote.version)
            })
            .build()
            .map_err(|e| e.to_string())?;
        let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
            return Ok(None);
        };
        let release = Release {
            url: manifest
                .release_url
                .unwrap_or_else(|| release_page_url(&self.repo, &update.version)),
            version: update.version.clone(),
            notes: update.body.clone(),
        };

        Ok(Some((update, release)))
    }

    pub async fn download(&self) -> Result<UpdateState, String> {
        let _busy = self.busy.lock().await;
        let mut pending = self.pending.lock().await;
        let Some(pending) = pending.as_mut() else {
            return Err("No update is ready to download. Check for updates first.".into());
        };
        if pending.bytes.is_some() {
            return Ok(self.set(self.state().ready()));
        }

        self.set(self.state().downloading(0, None));
        let mut downloaded = 0_u64;
        let mut last_progress = 0_u8;
        let result = pending
            .update
            .download(
                |chunk, total| {
                    downloaded += chunk as u64;
                    let next = self.state().downloading(downloaded, total);
                    if next.progress != Some(last_progress) {
                        last_progress = next.progress.unwrap_or(0);
                        self.set(next);
                    }
                },
                || {},
            )
            .await;

        match result {
            Ok(bytes) => {
                pending.bytes = Some(bytes);
                Ok(self.set(self.state().ready()))
            }
            Err(error) => {
                let message = format!("The update download failed: {error}");
                Ok(self.set(self.state().failed(message)))
            }
        }
    }

    /// Stops the backend, installs the verified bytes, and restarts. On Windows the installer
    /// exits the app itself. A failed install keeps the bytes so the user can retry.
    pub async fn apply(&self) -> Result<(), String> {
        let _busy = self.busy.lock().await;
        let Some(Pending {
            update,
            bytes: Some(bytes),
        }) = self.pending.lock().await.take()
        else {
            return Err("Download the update before installing it.".into());
        };

        self.set(self.state().applying());
        self.log
            .info("update-apply", &json!({ "version": update.version }));
        let stopped = match &self.runtime {
            Some(runtime) => runtime.stop_for_update().await,
            None => Ok(()),
        };
        let install = stopped.and_then(|()| update.install(&bytes).map_err(|e| e.to_string()));
        if let Err(error) = install {
            let message = format!("The update could not be installed: {error}");
            self.log
                .error("update-install-failed", &json!({ "error": message }));
            if let Some(window) = self.app.get_webview_window(MAIN_LABEL) {
                let _ = window.show();
                let _ = window.set_focus();
            }
            *self.pending.lock().await = Some(Pending {
                update,
                bytes: Some(bytes),
            });
            if let Some(runtime) = &self.runtime
                && runtime.server_url().is_empty()
            {
                runtime.start(true).await;
            }
            self.set(self.state().failed(message.clone()));
            return Err(message);
        }

        self.app.restart()
    }

    /// A downloaded but uninstalled update is dropped; the new track is checked right away.
    pub async fn set_track(&self, track: Track) -> Result<UpdateState, String> {
        let _busy = self.busy.lock().await;
        let current = self.state();
        if current.is_unsupported() {
            return Ok(current);
        }
        if current.channel == track {
            return Ok(current);
        }
        if current.is_transferring() {
            return Err("Wait for the current update to finish before switching tracks.".into());
        }

        write_track(&self.data_dir, track)
            .map_err(|error| format!("Could not save the update track: {error}"))?;
        *self.pending.lock().await = None;
        self.set(current.on_track(track));

        Ok(self.check_locked(false).await)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::update_state::Release;

    #[test]
    fn polls_slowly_while_idle_and_faster_while_an_update_is_waiting() {
        let idle = UpdateState::idle("0.9.1", Track::Stable);
        let available = idle.clone().available(
            Release {
                version: "0.9.2".into(),
                notes: None,
                url: "https://example.test/v0.9.2".into(),
            },
            "2026-01-01T00:00:00Z".into(),
        );

        assert_eq!(auto_poll_delay(&idle), AUTO_POLL_IDLE_INTERVAL);
        assert_eq!(auto_poll_delay(&available), AUTO_POLL_ACTIVE_INTERVAL);
        assert!(AUTO_POLL_IDLE_INTERVAL > AUTO_POLL_ACTIVE_INTERVAL);
    }
}
