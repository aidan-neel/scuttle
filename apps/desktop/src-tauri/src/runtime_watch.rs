use std::sync::Arc;

use serde_json::json;
use tokio::time::sleep;

use crate::log::Level;
use crate::runtime::{BoxFuture, RuntimeController, RuntimeEvent, Target};
use crate::server::ServerHandle;
use crate::watchdog::{self, Verdict, Watchdog, restart_delay};

impl RuntimeController {
    pub(crate) fn watch(
        self: Arc<Self>,
        server: ServerHandle,
        target: Target,
        generation: u64,
    ) -> BoxFuture<()> {
        Box::pin(async move {
            let mut dog = Watchdog::new(self.now_ms());
            let mut delay = watchdog::INTERVAL;
            loop {
                let due = self.now_ms() + u64::try_from(delay.as_millis()).unwrap_or(0);
                tokio::select! {
                    () = sleep(delay) => {}
                    detail = server.unexpected_exit() => {
                        self.recover(&server, target, generation, detail, false).await;
                        return;
                    }
                }
                if !self.is_current(generation) {
                    return;
                }

                let started = self.now_ms();
                let resumed = started.saturating_sub(due) > watchdog::RESUME_GAP_MS;
                let healthy = server.healthy(&self.http, watchdog::HEALTH_TIMEOUT).await;
                if !self.is_current(generation) {
                    return;
                }

                match dog.observe(due, started, self.now_ms(), healthy) {
                    Verdict::Healthy { reset_backoff } => {
                        if reset_backoff {
                            self.reset_restart_attempt();
                        }
                        delay = if resumed {
                            watchdog::INTERVAL
                        } else {
                            watchdog::HEALTHY_INTERVAL
                        };
                    }
                    Verdict::Retry => delay = watchdog::RETRY,
                    Verdict::Restart => {
                        let detail = format!("{} stopped answering health checks.", server.url);
                        self.recover(&server, target, generation, detail, true)
                            .await;
                        return;
                    }
                }
            }
        })
    }

    async fn recover(
        self: &Arc<Self>,
        failed: &ServerHandle,
        target: Target,
        generation: u64,
        detail: String,
        hung: bool,
    ) {
        let switch = self.switching.lock().await;
        let Some(next) = self.begin_recovery(generation) else {
            return;
        };
        self.log(
            Level::Warn,
            "backend-unhealthy",
            json!({ "detail": detail }),
        );
        self.update(|state| state.error = Some(format!("{detail} Restarting the backend…")));
        self.emit_service();
        failed.stop(hung).await;
        drop(switch);

        Arc::clone(self)
            .relaunch(target, Some(failed.url.clone()), next)
            .await;
    }

    pub(crate) async fn relaunch(
        self: Arc<Self>,
        target: Target,
        previous_url: Option<String>,
        generation: u64,
    ) {
        while self.is_current(generation) {
            let attempt = self.next_restart_attempt();
            tokio::select! {
                () = sleep(restart_delay(attempt)) => {}
                () = self.wake.notified() => {}
            }
            if !self.is_current(generation) {
                return;
            }

            let _switch = self.switching.lock().await;
            if !self.is_current(generation) {
                return;
            }
            match self.start_target(target.clone()).await {
                Ok(started) if !self.is_current(generation) => {
                    started.server.stop(false).await;
                    return;
                }
                Ok(started) => {
                    let server = started.verified(&self);
                    let url = server.url.clone();
                    self.attach(server, target.clone());
                    self.update(|state| {
                        state.active_mode = target.mode();
                        state.active_wsl_distro = target.distro();
                        state.error = None;
                    });
                    self.emit_service();
                    self.log(
                        Level::Info,
                        "backend-restarted",
                        json!({ "url": url, "attempt": attempt }),
                    );
                    if previous_url.as_deref() != Some(url.as_str()) {
                        (self.sink)(RuntimeEvent::Navigate(url));
                    }
                    return;
                }
                Err(detail) => {
                    self.log(
                        Level::Warn,
                        "backend-restart-failed",
                        json!({ "detail": detail, "attempt": attempt }),
                    );
                    self.update(|state| state.error = Some(format!("{detail} Retrying…")));
                }
            }
        }
    }
}
