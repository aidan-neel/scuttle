use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde_json::json;
use tokio::sync::Notify;
use tokio::time::Instant;

use crate::log::Level;
use crate::runtime_pref::{
    BackendMode, ModeInputs, Preference, RuntimeState, pick_default_distro, write_preference,
};
use crate::server::ServerHandle;
use crate::wsl::WslDistro;

pub type BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>;

const NO_DISTRO: &str = "No WSL distribution available. Fell back to local Windows backend.";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Target {
    Local,
    Wsl(String),
}

impl Target {
    pub(crate) const fn mode(&self) -> BackendMode {
        match self {
            Self::Local => BackendMode::Local,
            Self::Wsl(_) => BackendMode::Wsl,
        }
    }

    pub(crate) fn distro(&self) -> Option<String> {
        match self {
            Self::Local => None,
            Self::Wsl(name) => Some(name.clone()),
        }
    }
}

/// Starts server processes. The shell's launcher spawns Bun or `wsl.exe`.
pub trait Launcher: Send + Sync {
    fn start(&self, target: Target) -> BoxFuture<Result<ServerHandle, String>>;
    fn list_distros(&self) -> BoxFuture<Vec<WslDistro>>;
}

pub enum RuntimeEvent {
    State(RuntimeState),
    Serving(String),
    Navigate(String),
    Log(Level, &'static str, serde_json::Value),
}

pub type Sink = Arc<dyn Fn(RuntimeEvent) + Send + Sync>;

#[derive(Default)]
struct Inner {
    state: RuntimeState,
    active: Option<ServerHandle>,
    generation: u64,
    restart_attempt: u32,
    halted: bool,
}

/// `distros` is `None` when the launch did not wait for `wsl.exe -l -v`, so the listing that
/// [`RuntimeController::refresh_distros`] reports is left alone.
struct Requested {
    mode: BackendMode,
    distro: Option<String>,
    distros: Option<Vec<WslDistro>>,
}

impl Requested {
    fn apply(&self, state: &mut RuntimeState) {
        state.mode = self.mode;
        if self.distro.is_some() || self.distros.is_some() {
            state.preferred_wsl_distro.clone_from(&self.distro);
        }
        if let Some(distros) = &self.distros {
            state.available_distros.clone_from(distros);
            state.wsl_available = !distros.is_empty();
        }
        state.switching = false;
    }
}

/// Owns the backend server: launch, local fallback, health watchdog, restarts, and switching.
/// Every launch bumps `generation`, and background work stops once its generation is stale.
pub struct RuntimeController {
    pub(crate) launcher: Box<dyn Launcher>,
    pub(crate) sink: Sink,
    data_dir: PathBuf,
    inputs: ModeInputs,
    pub(crate) http: reqwest::Client,
    inner: Mutex<Inner>,
    switching: tokio::sync::Mutex<()>,
    pub(crate) wake: Notify,
    epoch: Instant,
}

impl RuntimeController {
    pub fn new(
        launcher: Box<dyn Launcher>,
        sink: Sink,
        data_dir: PathBuf,
        inputs: ModeInputs,
        http: reqwest::Client,
    ) -> Arc<Self> {
        Arc::new(Self {
            launcher,
            sink,
            data_dir,
            inner: Mutex::new(Inner {
                state: inputs.initial_state(),
                ..Inner::default()
            }),
            inputs,
            http,
            switching: tokio::sync::Mutex::new(()),
            wake: Notify::new(),
            epoch: Instant::now(),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn now_ms(&self) -> u64 {
        u64::try_from(self.epoch.elapsed().as_millis()).unwrap_or(u64::MAX)
    }

    pub fn state(&self) -> RuntimeState {
        self.lock().state.clone()
    }

    pub fn server_url(&self) -> String {
        self.lock()
            .active
            .as_ref()
            .map(|server| server.url.clone())
            .unwrap_or_default()
    }

    pub(crate) fn update(&self, change: impl FnOnce(&mut RuntimeState)) -> RuntimeState {
        let state = {
            let mut inner = self.lock();
            change(&mut inner.state);
            inner.state.clone()
        };
        (self.sink)(RuntimeEvent::State(state.clone()));

        state
    }

    pub(crate) fn log(&self, level: Level, event: &'static str, detail: serde_json::Value) {
        (self.sink)(RuntimeEvent::Log(level, event, detail));
    }

    pub(crate) fn is_current(&self, generation: u64) -> bool {
        let inner = self.lock();

        !inner.halted && inner.generation == generation
    }

    pub(crate) fn reset_restart_attempt(&self) {
        self.lock().restart_attempt = 0;
    }

    pub(crate) fn begin_recovery(&self, generation: u64) -> Option<u64> {
        let mut inner = self.lock();
        if inner.halted || inner.generation != generation {
            return None;
        }
        inner.generation += 1;
        inner.active = None;
        Some(inner.generation)
    }

    pub(crate) fn next_restart_attempt(&self) -> u32 {
        let mut inner = self.lock();
        inner.restart_attempt += 1;
        inner.restart_attempt - 1
    }

    /// Lets a pending restart skip the rest of its backoff.
    pub fn retry_now(&self) {
        self.wake.notify_waiters();
    }

    async fn list_distros(&self) -> Vec<WslDistro> {
        if self.inputs.is_windows {
            self.launcher.list_distros().await
        } else {
            Vec::new()
        }
    }

    /// Reports WSL distros once `wsl.exe -l -v` answers, which can take seconds, without
    /// holding up a backend that does not need them.
    fn refresh_distros(self: &Arc<Self>) {
        if !self.inputs.is_windows {
            return;
        }

        let runtime = Arc::clone(self);
        tokio::spawn(async move {
            let distros = runtime.list_distros().await;
            if runtime.lock().halted {
                return;
            }
            let fallback = runtime.inputs.resolve(&distros).wsl_distro;
            runtime.update(|state| {
                state.wsl_available = !distros.is_empty();
                if state.preferred_wsl_distro.is_none() {
                    state.preferred_wsl_distro = fallback;
                }
                state.available_distros = distros;
            });
        });
    }

    /// Starts the preferred backend. When the preference cannot pick WSL, the local server
    /// starts and settles without waiting for `wsl.exe -l -v`.
    pub async fn start(self: &Arc<Self>, navigate: bool) {
        self.lock().halted = false;
        let (requested, started) = if self.inputs.starts_local_without_distros() {
            self.refresh_distros();
            let desired = self.inputs.resolve(&[]);
            let requested = Requested {
                mode: desired.mode,
                distro: desired.wsl_distro,
                distros: None,
            };
            (requested, Some(self.launcher.start(Target::Local).await))
        } else {
            let distros = self.list_distros().await;
            let desired = self.inputs.resolve(&distros);
            let requested = Requested {
                mode: desired.mode,
                distro: desired.wsl_distro,
                distros: Some(distros),
            };
            (requested, None)
        };

        match self.launch(requested, navigate, started).await {
            Ok(state) => self.log(
                Level::Info,
                "backend-started",
                json!({ "mode": state.active_mode, "distro": state.active_wsl_distro, "error": state.error }),
            ),
            Err(error) => self.log(Level::Error, "backend-start-failed", json!({ "error": error })),
        }
    }

    async fn launch(
        self: &Arc<Self>,
        requested: Requested,
        navigate: bool,
        started: Option<Result<ServerHandle, String>>,
    ) -> Result<RuntimeState, String> {
        let generation = {
            let mut inner = self.lock();
            inner.generation += 1;
            inner.generation
        };
        let target = match (requested.mode, &requested.distro) {
            (BackendMode::Local, _) => Some(Target::Local),
            (BackendMode::Wsl, Some(name)) => Some(Target::Wsl(name.clone())),
            (BackendMode::Wsl, None) => None,
        };
        let first = match (target.clone(), started) {
            (Some(Target::Local), Some(started)) => started,
            (target, started) => {
                if let Some(Ok(unused)) = started {
                    unused.stop(false).await;
                }
                match target {
                    Some(target) => self.launcher.start(target).await,
                    None => Err(NO_DISTRO.to_owned()),
                }
            }
        };

        let failure = match (first, target) {
            (Ok(server), Some(target)) => {
                return Ok(self
                    .settle(server, generation, target, None, &requested, navigate)
                    .await);
            }
            (Ok(server), None) => {
                server.stop(false).await;
                NO_DISTRO.to_owned()
            }
            (Err(failure), _) => failure,
        };
        if requested.mode == BackendMode::Wsl
            && let Ok(server) = self.launcher.start(Target::Local).await
        {
            let error = Some(failure);
            let state = self.settle(
                server,
                generation,
                Target::Local,
                error,
                &requested,
                navigate,
            );
            return Ok(state.await);
        }
        if !self.is_current(generation) {
            return Ok(self.state());
        }

        self.update(|state| {
            requested.apply(state);
            state.active_mode = BackendMode::Local;
            state.active_wsl_distro = None;
            state.error = Some(failure.clone());
        });
        tokio::spawn(Arc::clone(self).relaunch(Target::Local, None, generation));

        Err(failure)
    }

    async fn settle(
        self: &Arc<Self>,
        server: ServerHandle,
        generation: u64,
        target: Target,
        error: Option<String>,
        requested: &Requested,
        navigate: bool,
    ) -> RuntimeState {
        if !self.is_current(generation) {
            server.stop(false).await;
            return self.state();
        }

        let url = server.url.clone();
        self.attach(server, target.clone());
        let state = self.update(|state| {
            requested.apply(state);
            state.active_mode = target.mode();
            state.active_wsl_distro = target.distro();
            state.error = error;
        });
        if navigate {
            (self.sink)(RuntimeEvent::Navigate(url));
        }

        state
    }

    pub(crate) fn attach(self: &Arc<Self>, server: ServerHandle, target: Target) {
        (self.sink)(RuntimeEvent::Serving(server.url.clone()));
        let generation = {
            let mut inner = self.lock();
            inner.generation += 1;
            inner.active = Some(server.clone());
            inner.generation
        };
        tokio::spawn(Arc::clone(self).watch(server, target, generation));
    }

    pub async fn set_preference(
        self: &Arc<Self>,
        mode: BackendMode,
        wsl_distro: Option<String>,
    ) -> Result<RuntimeState, String> {
        let Ok(_switch) = self.switching.try_lock() else {
            return Err("A backend runtime switch is already in progress.".into());
        };
        let requested_distro = wsl_distro
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty());
        let preferred = requested_distro.or_else(|| self.state().preferred_wsl_distro);
        let (distro, distros) = match mode {
            BackendMode::Wsl => {
                let distros = self.list_distros().await;
                (
                    preferred.or_else(|| pick_default_distro(&distros)),
                    Some(distros),
                )
            }
            BackendMode::Local => (preferred, None),
        };
        if self.lock().halted {
            return Ok(self.state());
        }

        let requested = Requested {
            mode,
            distro,
            distros,
        };
        if mode == BackendMode::Wsl && (!self.inputs.is_windows || requested.distro.is_none()) {
            let error = if self.inputs.is_windows {
                "No WSL distribution is installed."
            } else {
                "WSL backend is only supported on Windows."
            };
            let distros = requested.distros.unwrap_or_default();
            return Ok(self.update(|state| {
                state.wsl_available = !distros.is_empty();
                state.available_distros = distros;
                state.error = Some(error.into());
            }));
        }
        if mode == BackendMode::Local {
            self.refresh_distros();
        }

        let preference = Preference {
            mode,
            wsl_distro: requested.distro.clone(),
        };
        let same_target = {
            let inner = self.lock();
            inner.active.is_some()
                && inner.state.active_mode == mode
                && (mode == BackendMode::Local || inner.state.active_wsl_distro == requested.distro)
        };
        if same_target {
            self.persist_choice(&preference);
            return Ok(self.update(|state| {
                requested.apply(state);
                state.error = None;
            }));
        }

        self.update(|state| {
            requested.apply(state);
            state.switching = true;
            state.error = None;
        });
        let previous = {
            let mut inner = self.lock();
            inner.generation += 1;
            inner.restart_attempt = 0;
            inner.active.take()
        };
        self.wake.notify_waiters();
        if let Some(previous) = previous {
            previous.stop(false).await;
        }
        let result = self.launch(requested, true, None).await;
        if matches!(&result, Ok(s) if s.active_mode == mode && s.error.is_none()) {
            self.persist_choice(&preference);
        }
        if self.state().switching {
            self.update(|state| state.switching = false);
        }

        result
    }

    fn persist_choice(&self, preference: &Preference) {
        self.lock().state.preference_chosen = true;
        if let Err(error) = write_preference(&self.data_dir, preference) {
            self.log(
                Level::Error,
                "runtime-preference-write-failed",
                json!({ "error": error.to_string() }),
            );
        }
    }

    /// Stops the backend and any pending restart. [`Self::start`] brings it back.
    pub async fn stop(&self) {
        let previous = {
            let mut inner = self.lock();
            inner.halted = true;
            inner.generation += 1;
            inner.active.take()
        };
        self.wake.notify_waiters();
        if let Some(previous) = previous {
            previous.stop(false).await;
        }
    }
}

#[cfg(test)]
#[path = "runtime_tests.rs"]
mod tests;
