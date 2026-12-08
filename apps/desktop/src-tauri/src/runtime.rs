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

struct Requested {
    mode: BackendMode,
    distro: Option<String>,
    distros: Vec<WslDistro>,
}

impl Requested {
    fn apply(&self, state: &mut RuntimeState) {
        state.mode = self.mode;
        state.preferred_wsl_distro.clone_from(&self.distro);
        state.available_distros.clone_from(&self.distros);
        state.wsl_available = !self.distros.is_empty();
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

    /// Starts the preferred backend. When the preference cannot pick WSL, the local server
    /// starts while `wsl.exe -l -v` is still answering.
    pub async fn start(self: &Arc<Self>, navigate: bool) {
        self.lock().halted = false;
        let (distros, started) = if self.inputs.starts_local_without_distros() {
            let (distros, server) =
                tokio::join!(self.list_distros(), self.launcher.start(Target::Local));
            (distros, Some(server))
        } else {
            (self.list_distros().await, None)
        };
        let desired = self.inputs.resolve(&distros);
        let requested = Requested {
            mode: desired.mode,
            distro: desired.wsl_distro,
            distros,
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
        let distros = self.list_distros().await;
        let requested_distro = wsl_distro
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty());
        let preferred = requested_distro.or_else(|| self.state().preferred_wsl_distro);
        let distro = match mode {
            BackendMode::Wsl => preferred.or_else(|| pick_default_distro(&distros)),
            BackendMode::Local => preferred,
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
            return Ok(self.update(|state| {
                state.available_distros.clone_from(&requested.distros);
                state.wsl_available = !requested.distros.is_empty();
                state.error = Some(error.into());
            }));
        }

        let preference = Preference {
            mode,
            wsl_distro: requested.distro.clone(),
        };
        self.lock().state.preference_chosen = true;
        if let Err(error) = write_preference(&self.data_dir, &preference) {
            self.log(
                Level::Error,
                "runtime-preference-write-failed",
                json!({ "error": error.to_string() }),
            );
        }
        let same_target = {
            let inner = self.lock();
            inner.active.is_some()
                && inner.state.active_mode == mode
                && (mode == BackendMode::Local || inner.state.active_wsl_distro == requested.distro)
        };
        if same_target {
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
        if self.state().switching {
            self.update(|state| state.switching = false);
        }

        result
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
mod tests {
    use super::*;

    struct Failing;

    impl Launcher for Failing {
        fn start(&self, target: Target) -> BoxFuture<Result<ServerHandle, String>> {
            Box::pin(async move { Err(format!("{target:?} failed to start.")) })
        }

        fn list_distros(&self) -> BoxFuture<Vec<WslDistro>> {
            Box::pin(async { Vec::new() })
        }
    }

    fn controller(
        inputs: ModeInputs,
        events: Arc<Mutex<Vec<RuntimeState>>>,
    ) -> Arc<RuntimeController> {
        let sink: Sink = Arc::new(move |event| {
            if let RuntimeEvent::State(state) = event {
                events
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(state);
            }
        });

        RuntimeController::new(
            Box::new(Failing),
            sink,
            std::env::temp_dir(),
            inputs,
            crate::test_support::http_client(),
        )
    }

    #[tokio::test]
    async fn reports_the_failure_and_stays_local_when_no_server_starts() {
        let events = Arc::new(Mutex::new(Vec::new()));
        let runtime = controller(ModeInputs::default(), events.clone());
        runtime.start(false).await;
        let state = runtime.state();
        runtime.stop().await;
        assert_eq!(state.active_mode, BackendMode::Local);
        assert_eq!(state.error.as_deref(), Some("Local failed to start."));
        assert!(runtime.server_url().is_empty());
        let recorded = events.lock().unwrap_or_else(PoisonError::into_inner).len();
        assert!(recorded > 0);
    }

    #[tokio::test]
    async fn refuses_wsl_off_windows_without_touching_the_backend() {
        let events = Arc::new(Mutex::new(Vec::new()));
        let runtime = controller(ModeInputs::default(), events);

        let state = runtime.set_preference(BackendMode::Wsl, None).await;

        assert_eq!(
            state.ok().and_then(|s| s.error).as_deref(),
            Some("WSL backend is only supported on Windows.")
        );
    }
}
