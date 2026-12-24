use super::*;

const ATTACHED_LONG_AGO: u64 = 0;
const NOW: u64 = 600_000;

fn check(started: u64, elapsed: u64) -> CheckTimes {
    CheckTimes {
        due: started,
        started,
        finished: started + elapsed,
    }
}

/// Repeats `probe` as the watch loop would and returns when the watchdog asks for a restart.
fn restart_time(
    watchdog: &mut Watchdog,
    start: u64,
    elapsed: u64,
    probe: &Probe,
    until: u64,
) -> Option<u64> {
    let mut started = start;
    while started < until {
        let times = check(started, elapsed);
        match watchdog.observe(times, probe) {
            Verdict::Restart => return Some(times.finished),
            Verdict::Retry { delay } => {
                started = times.finished + u64::try_from(delay.as_millis()).unwrap_or(u64::MAX);
            }
            Verdict::Healthy { .. } => return None,
        }
    }

    None
}

#[test]
fn backs_off_exponentially_up_to_fifteen_seconds() {
    assert_eq!(restart_delay(0), Duration::from_millis(250));
    assert_eq!(restart_delay(3), Duration::from_secs(2));
    assert_eq!(restart_delay(6), Duration::from_secs(15));
    assert_eq!(restart_delay(200), Duration::from_secs(15));
}

#[test]
fn restarts_a_server_that_is_gone_on_the_second_check() {
    for probe in [Probe::Refused, Probe::Replaced] {
        let mut watchdog = Watchdog::new(ATTACHED_LONG_AGO);

        let restarted = restart_time(&mut watchdog, NOW, 100, &probe, NOW + 60_000);

        assert_eq!(restarted, Some(NOW + 1_200), "{probe:?}");
    }
}

#[test]
fn restarts_a_gone_server_even_while_it_is_fresh() {
    let mut watchdog = Watchdog::new(NOW);

    let restarted = restart_time(&mut watchdog, NOW, 100, &Probe::Refused, NOW + 60_000);

    assert_eq!(restarted, Some(NOW + 1_200));
}

#[test]
fn gives_a_slow_server_two_minutes_before_it_restarts() {
    for probe in [Probe::TimedOut, Probe::Failed("status 503".into())] {
        let mut watchdog = Watchdog::new(ATTACHED_LONG_AGO);

        let restarted = restart_time(&mut watchdog, NOW, 10_000, &probe, NOW + 600_000);

        assert!(
            restarted.is_some_and(|at| (NOW + 120_000..=NOW + 135_000).contains(&at)),
            "{probe:?}: {restarted:?}"
        );
    }
}

#[test]
fn starts_counting_a_fresh_servers_slowness_after_its_first_minute() {
    let mut watchdog = Watchdog::new(NOW);

    let restarted = restart_time(
        &mut watchdog,
        NOW + 4_000,
        10_000,
        &Probe::TimedOut,
        NOW + 600_000,
    );

    assert!(
        restarted.is_some_and(|at| (NOW + 180_000..=NOW + 195_000).contains(&at)),
        "{restarted:?}"
    );
}

#[test]
fn does_not_add_up_refusals_with_timeouts_between_them() {
    let mut watchdog = Watchdog::new(ATTACHED_LONG_AGO);

    for (at, probe) in [
        (NOW, Probe::Refused),
        (NOW + 2_000, Probe::TimedOut),
        (NOW + 17_000, Probe::Refused),
    ] {
        let verdict = watchdog.observe(check(at, 100), &probe);
        assert!(matches!(verdict, Verdict::Retry { .. }), "{probe:?}");
    }
}

#[test]
fn a_healthy_check_clears_earlier_failures() {
    let mut watchdog = Watchdog::new(ATTACHED_LONG_AGO);
    watchdog.observe(check(NOW, 10_000), &Probe::TimedOut);
    watchdog.observe(check(NOW + 100_000, 100), &Probe::Healthy);

    let restarted = restart_time(
        &mut watchdog,
        NOW + 115_000,
        10_000,
        &Probe::TimedOut,
        NOW + 230_000,
    );

    assert_eq!(restarted, None);
}

#[test]
fn resets_backoff_after_a_minute_of_health() {
    let mut watchdog = Watchdog::new(NOW);

    for (after, reset_backoff) in [(59_000, false), (60_000, true)] {
        assert_eq!(
            watchdog.observe(check(NOW + after, 0), &Probe::Healthy),
            Verdict::Healthy { reset_backoff }
        );
    }
}

#[test]
fn gives_a_grace_period_after_the_host_wakes_from_sleep() {
    let mut watchdog = Watchdog::new(ATTACHED_LONG_AGO);
    let woke = NOW + 3_600_000;
    let first = CheckTimes {
        due: NOW,
        started: woke,
        finished: woke + 100,
    };

    for times in [first, check(woke + 1_100, 100), check(woke + 2_200, 100)] {
        let verdict = watchdog.observe(times, &Probe::Refused);
        assert!(matches!(verdict, Verdict::Retry { .. }), "{times:?}");
    }
}
