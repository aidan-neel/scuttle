import { Pause, Play } from "@mynaui/icons-react";

import { useMotion } from "@/lib/motion/MotionProvider";

export const PauseToggle = () => {
  const { paused, reducedMotion, togglePaused } = useMotion();
  const label = reducedMotion ? "Motion reduced" : paused ? "Resume motion" : "Pause motion";
  const Icon = paused || reducedMotion ? Play : Pause;

  return (
    <button
      type="button"
      onClick={togglePaused}
      disabled={reducedMotion}
      aria-label={label}
      title={reducedMotion ? "Your system asks for reduced motion" : undefined}
      className="site-quiet focus-ring"
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="site-quiet-label">{label}</span>
    </button>
  );
};
