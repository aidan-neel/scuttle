use std::time::Duration;

use super::HudState;

/// Same-phase updates (audio level, elapsed time) reach the HUD at most this often.
const HUD_FRAME: Duration = Duration::from_millis(33);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Delivery {
    Skip,
    Now,
    After(Duration),
}

/// Phase changes go out at once; a burst of same-phase updates is coalesced to one per frame.
pub(super) fn delivery(
    previous: &HudState,
    next: &HudState,
    since_push: Option<Duration>,
) -> Delivery {
    if previous == next {
        return Delivery::Skip;
    }
    if previous.phase != next.phase {
        return Delivery::Now;
    }

    match since_push.and_then(|elapsed| HUD_FRAME.checked_sub(elapsed)) {
        Some(wait) if !wait.is_zero() => Delivery::After(wait),
        _ => Delivery::Now,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::voice::Phase;

    fn recording(level: f64) -> HudState {
        HudState {
            phase: Phase::Recording,
            level: Some(level),
            ..HudState::default()
        }
    }

    #[test]
    fn skips_a_hud_state_identical_to_the_last_one() {
        let state = recording(0.4);

        assert_eq!(delivery(&state, &state, None), Delivery::Skip);
    }

    #[test]
    fn delivers_phase_changes_at_once_even_inside_a_frame() {
        let next = HudState {
            phase: Phase::Transcribing,
            ..HudState::default()
        };

        assert_eq!(
            delivery(&recording(0.4), &next, Some(Duration::ZERO)),
            Delivery::Now
        );
    }

    #[test]
    fn coalesces_same_phase_level_updates_to_one_per_frame() {
        let (previous, next) = (recording(0.4), recording(0.5));

        assert_eq!(
            delivery(&previous, &next, Some(Duration::from_millis(13))),
            Delivery::After(Duration::from_millis(20))
        );
        assert_eq!(delivery(&previous, &next, Some(HUD_FRAME)), Delivery::Now);
        assert_eq!(delivery(&previous, &next, None), Delivery::Now);
    }
}
