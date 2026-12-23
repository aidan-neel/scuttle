import type { VoiceHudState } from "@scuttle/contracts";

const HUD_THROTTLE_MS = 100;

/** Drives the desktop overlay, which only shows dictation started from outside the app. */
export function createVoiceHud(deps: {
  readonly setHud: (state: VoiceHudState) => void;
  readonly isEnabled: () => boolean;
}) {
  let active = false;
  let sentAt = 0;

  const push = (state: VoiceHudState) => {
    if (!active || !deps.isEnabled()) return;
    sentAt = performance.now();
    deps.setHud(state);
    if (state.phase === "idle") active = false;
  };

  return {
    push,
    pushThrottled: (state: () => VoiceHudState) => {
      if (performance.now() - sentAt >= HUD_THROTTLE_MS) push(state());
    },
    setActive: (next: boolean) => {
      active = next;
    },
  };
}
