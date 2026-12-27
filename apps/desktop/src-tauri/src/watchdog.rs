use std::time::Duration;

use crate::health::Probe;

pub const INTERVAL: Duration = Duration::from_secs(4);
pub const HEALTHY_INTERVAL: Duration = Duration::from_secs(15);
/// A busy server that answers within this is healthy, however slow it feels.
pub const HEALTH_TIMEOUT: Duration = Duration::from_secs(10);
const GONE_RETRY: Duration = Duration::from_secs(1);
const SLOW_RETRY: Duration = Duration::from_secs(5);
/// One refused connection can be a full accept queue, so a second one has to confirm it.
const GONE_CHECKS_BEFORE_RESTART: u32 = 2;
/// A restart cuts off every running turn, so a server that is alive gets time to catch up. The
/// starved servers this replaced a 10 second limit for had been busy for under a minute.
const SLOW_LIMIT_MS: u64 = 120_000;
/// A fresh server resumes every interrupted session at once, so its slowness counts only after this.
const STARTUP_GRACE_MS: u64 = 60_000;
const BACKOFF_BASE_MS: u64 = 250;
const BACKOFF_MAX_MS: u64 = 15_000;
const HEALTHY_RESET_MS: u64 = 60_000;
pub const RESUME_GAP_MS: u64 = 10_000;
const RESUME_GRACE_MS: u64 = 30_000;

/// `min(15s, 250ms * 2^attempt)`.
pub fn restart_delay(attempt: u32) -> Duration {
    let factor = 1_u64.checked_shl(attempt).unwrap_or(u64::MAX);

    Duration::from_millis(BACKOFF_BASE_MS.saturating_mul(factor).min(BACKOFF_MAX_MS))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Healthy { reset_backoff: bool },
    Retry { delay: Duration },
    Restart,
}

/// When a health check was due, started and finished, in monotonic milliseconds.
#[derive(Clone, Copy, Debug)]
pub struct CheckTimes {
    pub due: u64,
    pub started: u64,
    pub finished: u64,
}

/// Health-check bookkeeping for one attached server. Times are monotonic milliseconds.
#[derive(Clone, Copy, Debug)]
pub struct Watchdog {
    attached_at: u64,
    gone_checks: u32,
    failing_since: Option<u64>,
    wake_grace_until: u64,
}

impl Watchdog {
    pub const fn new(attached_at: u64) -> Self {
        Self {
            attached_at,
            gone_checks: 0,
            failing_since: None,
            wake_grace_until: 0,
        }
    }

    /// Timers stop while the machine sleeps, so a check that starts or runs far past its due
    /// time means the host just woke up, and the backend gets a grace period before it is judged.
    pub fn observe(&mut self, check: CheckTimes, probe: &Probe) -> Verdict {
        let CheckTimes {
            due,
            started,
            finished,
        } = check;
        let check_budget = u64::try_from(HEALTH_TIMEOUT.as_millis()).unwrap_or(u64::MAX);
        let resumed = started.saturating_sub(due) > RESUME_GAP_MS
            || finished.saturating_sub(started) > check_budget + RESUME_GAP_MS;
        if resumed {
            self.clear_failures();
            self.wake_grace_until = finished + RESUME_GRACE_MS;
        }
        if *probe == Probe::Healthy {
            self.clear_failures();
            let reset_backoff = finished.saturating_sub(self.attached_at) >= HEALTHY_RESET_MS;
            return Verdict::Healthy { reset_backoff };
        }
        if finished < self.wake_grace_until {
            return Verdict::Retry { delay: GONE_RETRY };
        }

        if probe.is_gone() {
            self.gone_checks += 1;
        } else {
            self.gone_checks = 0;
        }
        let failing_since = *self.failing_since.get_or_insert(started);
        let slow_since = failing_since.max(self.attached_at + STARTUP_GRACE_MS);
        if self.gone_checks >= GONE_CHECKS_BEFORE_RESTART
            || finished.saturating_sub(slow_since) >= SLOW_LIMIT_MS
        {
            return Verdict::Restart;
        }

        let delay = if probe.is_gone() {
            GONE_RETRY
        } else {
            SLOW_RETRY
        };
        Verdict::Retry { delay }
    }

    fn clear_failures(&mut self) {
        self.gone_checks = 0;
        self.failing_since = None;
    }
}

#[cfg(test)]
#[path = "watchdog_tests.rs"]
mod tests;
