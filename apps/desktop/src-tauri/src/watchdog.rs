use std::time::Duration;

pub const INTERVAL: Duration = Duration::from_secs(4);
pub const HEALTHY_INTERVAL: Duration = Duration::from_secs(15);
pub const RETRY: Duration = Duration::from_secs(1);
pub const HEALTH_TIMEOUT: Duration = Duration::from_millis(2_500);
const FAILURES_BEFORE_RESTART: u32 = 3;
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
    Retry,
    Restart,
}

/// Health-probe bookkeeping for one attached server. Times are monotonic milliseconds.
#[derive(Clone, Copy, Debug)]
pub struct Watchdog {
    attached_at: u64,
    failures: u32,
    grace_until: u64,
}

impl Watchdog {
    pub const fn new(attached_at: u64) -> Self {
        Self {
            attached_at,
            failures: 0,
            grace_until: 0,
        }
    }

    /// Timers stop while the machine sleeps, so a probe that starts or runs far past its due
    /// time means the host just woke up, and the backend gets a grace period before it is judged.
    pub fn observe(&mut self, due: u64, started: u64, finished: u64, healthy: bool) -> Verdict {
        let probe_budget = u64::try_from(HEALTH_TIMEOUT.as_millis()).unwrap_or(u64::MAX);
        let resumed = started.saturating_sub(due) > RESUME_GAP_MS
            || finished.saturating_sub(started) > probe_budget + RESUME_GAP_MS;
        if resumed {
            self.failures = 0;
            self.grace_until = finished + RESUME_GRACE_MS;
        }
        if healthy {
            self.failures = 0;
            let reset_backoff = finished.saturating_sub(self.attached_at) >= HEALTHY_RESET_MS;
            return Verdict::Healthy { reset_backoff };
        }
        if finished >= self.grace_until {
            self.failures += 1;
        }

        if self.failures >= FAILURES_BEFORE_RESTART {
            Verdict::Restart
        } else {
            Verdict::Retry
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backs_off_exponentially_up_to_fifteen_seconds() {
        assert_eq!(restart_delay(0), Duration::from_millis(250));
        assert_eq!(restart_delay(3), Duration::from_millis(2_000));
        assert_eq!(restart_delay(6), Duration::from_secs(15));
        assert_eq!(restart_delay(200), Duration::from_secs(15));
    }

    #[test]
    fn restarts_after_three_consecutive_failures() {
        let mut watchdog = Watchdog::new(0);

        assert_eq!(watchdog.observe(4_000, 4_000, 4_100, false), Verdict::Retry);
        assert_eq!(watchdog.observe(5_100, 5_100, 5_200, false), Verdict::Retry);
        assert_eq!(
            watchdog.observe(6_200, 6_200, 6_300, false),
            Verdict::Restart
        );
    }

    #[test]
    fn a_healthy_probe_clears_failures() {
        let mut watchdog = Watchdog::new(0);
        watchdog.observe(4_000, 4_000, 4_100, false);
        watchdog.observe(5_100, 5_100, 5_200, false);

        assert_eq!(
            watchdog.observe(6_200, 6_200, 6_300, true),
            Verdict::Healthy {
                reset_backoff: false
            }
        );
        assert_eq!(
            watchdog.observe(10_300, 10_300, 10_400, false),
            Verdict::Retry
        );
    }

    #[test]
    fn resets_backoff_after_a_minute_of_health() {
        let mut watchdog = Watchdog::new(1_000);

        assert_eq!(
            watchdog.observe(61_000, 61_000, 61_100, true),
            Verdict::Healthy {
                reset_backoff: true
            }
        );
    }

    #[test]
    fn gives_a_grace_period_after_the_host_wakes_from_sleep() {
        let mut watchdog = Watchdog::new(0);

        for minute in 1..=3 {
            let due = 4_000 * minute;
            let woke = due + 3_600_000;
            assert_eq!(
                watchdog.observe(due, woke, woke + 100, false),
                Verdict::Retry
            );
        }
    }
}
