import type { VoiceTarget } from "./voiceSnapshot.ts";

export function createVoiceTargets(onChange: (mounted: ReadonlyArray<string>) => void) {
  const targets: VoiceTarget[] = [];
  let lastFocusedId: string | null = null;

  const mounted = (id: string | null): VoiceTarget | null =>
    targets.find((target) => target.id === id) ?? null;

  return {
    mounted,
    choose: (preferred: string | null): string | null => {
      const focused = targets.find((target) => target.root()?.contains(document.activeElement));
      return (
        (mounted(preferred) ?? focused ?? mounted(lastFocusedId) ?? targets.at(-1) ?? null)?.id ??
        null
      );
    },
    register: (target: VoiceTarget) => {
      targets.push(target);
      onChange(targets.map(({ id }) => id));
      return () => {
        const index = targets.indexOf(target);
        if (index < 0) return;
        targets.splice(index, 1);
        if (lastFocusedId === target.id) lastFocusedId = null;
        onChange(targets.map(({ id }) => id));
      };
    },
    noteFocus: (targetId: string) => {
      lastFocusedId = targetId;
    },
  };
}
