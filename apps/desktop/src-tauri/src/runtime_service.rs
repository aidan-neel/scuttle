use std::sync::Arc;

use serde_json::json;

use super::{
    BackendMode, Requested, RuntimeController, RuntimeEvent, ServerHandle, ServiceState, Target,
};
use crate::background_service::WSL;
use crate::log::Level;
use crate::self_dev;

pub(crate) struct Started {
    pub server: ServerHandle,
    pending_generation: Option<String>,
}

impl Started {
    fn bundled(server: ServerHandle) -> Self {
        Self {
            server,
            pending_generation: None,
        }
    }

    pub(crate) fn verified(self, runtime: &RuntimeController) -> ServerHandle {
        if let Some(id) = self.pending_generation
            && let Err(error) = self_dev::mark_verified(&runtime.data_dir, &id)
        {
            runtime.log(
                Level::Warn,
                "self-dev-verification-write-failed",
                json!({ "error": error }),
            );
        }

        self.server
    }
}

impl RuntimeController {
    pub fn service_state(&self) -> ServiceState {
        let service = match &self.service {
            Ok(service) => service,
            Err(reason) => return ServiceState::unsupported(reason),
        };
        let inner = self.lock();
        if inner.state.active_mode == BackendMode::Wsl {
            return ServiceState::unsupported(WSL);
        }

        let attached = inner.active.as_ref().is_some_and(ServerHandle::is_attached);
        service.state(
            attached,
            inner.service_error.clone(),
            inner.service_reason.clone(),
        )
    }

    pub(crate) fn emit_service(&self) -> ServiceState {
        let state = self.service_state();
        (self.sink)(RuntimeEvent::Service(state.clone()));
        state
    }

    async fn start_child(&self, target: Target) -> Result<Started, String> {
        let candidate = match target {
            Target::Local => self_dev::read_active_override(&self.data_dir),
            Target::Wsl(_) => None,
        };
        let Some(build) = candidate else {
            return self.launcher.start(target).await.map(Started::bundled);
        };

        let failure = match self.launcher.start(target.clone()).await {
            Ok(server) => {
                return Ok(Started {
                    server,
                    pending_generation: build.pending_verification.then_some(build.generation_id),
                });
            }
            Err(error) => error,
        };

        let current = self_dev::read_active_override(&self.data_dir);
        if current.is_none_or(|next| next.generation_id != build.generation_id)
            || !self_dev::clear_override(&self.data_dir, Some(&failure))
        {
            return Err(failure);
        }

        self.log(
            Level::Warn,
            "self-dev-override-rolled-back",
            json!({ "generationId": build.generation_id }),
        );
        self.launcher.start(target).await.map(Started::bundled)
    }

    pub(crate) async fn start_target(&self, target: Target) -> Result<Started, String> {
        let Some(service) = self
            .service
            .as_ref()
            .ok()
            .filter(|service| service.enabled())
        else {
            return self.start_child(target).await;
        };

        if target != Target::Local {
            service.stop(true).await?;
            service.persist(false)?;
            return self.start_child(target).await;
        }

        match service.attach().await {
            Ok((server, reason)) => {
                let mut inner = self.lock();
                inner.service_reason = reason;
                inner.service_error = None;
                return Ok(Started::bundled(server));
            }
            Err(error) => {
                let cleanup = service.stop(false).await;
                self.lock().service_error = Some(match cleanup {
                    Ok(()) => error,
                    Err(detail) => format!("{error} {detail}"),
                });
            }
        }

        self.start_child(target).await
    }

    pub async fn stop_for_update(&self) -> Result<(), String> {
        let _switch = self.switching.lock().await;
        if cfg!(windows)
            && let Ok(service) = &self.service
            && service.enabled()
        {
            service.stop(true).await?;
        }
        self.stop().await;
        Ok(())
    }

    pub(super) async fn detach(&self) {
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
    }

    pub async fn set_service(self: &Arc<Self>, enabled: bool) -> Result<ServiceState, String> {
        let _switch = self
            .switching
            .try_lock()
            .map_err(|_| "A backend switch is already in progress.")?;
        let state = self.service_state();
        if !state.supported || self.lock().halted {
            return Ok(state);
        }
        if state.enabled == enabled && state.attached == enabled && state.error.is_none() {
            return Ok(state);
        }

        let service = self.service.as_ref().map_err(Clone::clone)?;
        if !enabled && let Err(error) = service.uninstall(state.attached).await {
            self.lock().service_error = Some(error);
            return Ok(self.emit_service());
        }
        service.persist(enabled)?;
        {
            let mut inner = self.lock();
            inner.service_error = None;
            inner.service_reason = None;
        }
        if !enabled && !state.attached {
            return Ok(self.emit_service());
        }

        self.update(|s| s.switching = true);
        let previous_url = self.server_url();
        self.detach().await;
        let result = self.start_target(Target::Local).await;
        let navigate = result
            .as_ref()
            .is_ok_and(|started| started.server.url != previous_url);
        let requested = Requested::new(BackendMode::Local, self.state().preferred_wsl_distro, None);
        if let Err(error) = self.launch(requested, navigate, Some(result)).await {
            self.lock().service_error = Some(error);
        }
        Ok(self.emit_service())
    }
}
