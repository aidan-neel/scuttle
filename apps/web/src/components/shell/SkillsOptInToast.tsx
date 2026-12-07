import type { UpdateSkillSettingsInput } from "@scuttle/contracts";
import { useRouterState } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { COMPOSER_DOCK_CLEARANCE } from "@/components/thread/ComposerDock.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { spring } from "@/lib/motion";
import { isSettingsPath } from "@/lib/settingsReturn.ts";
import { shouldShowSkillsOptIn } from "@/lib/skillSettings.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { tabFromPathname } from "@/lib/workspaceTabs.ts";

export type SkillsToastPlacement = "corner" | "above-composer";

export const skillsToastPlacement = (pathname: string): SkillsToastPlacement | null => {
  if (isSettingsPath(pathname)) return null;
  return tabFromPathname(pathname) === null ? "corner" : "above-composer";
};

const ABOVE_COMPOSER = { bottom: `calc(var(${COMPOSER_DOCK_CLEARANCE}, 0.25rem) + 0.75rem)` };

export function SkillsOptInToast({
  visible,
  placement = "corner",
  onEnable,
  onDismiss,
}: {
  readonly visible: boolean;
  readonly placement?: SkillsToastPlacement;
  readonly onEnable: () => void;
  readonly onDismiss: () => void;
}) {
  const still = useReducedMotion() === true;
  const offset = (y: number) => (still ? {} : { y });

  return (
    <AnimatePresence>
      {visible && (
        <motion.section
          aria-label="Skills"
          initial={{ opacity: 0, ...offset(12) }}
          animate={{ opacity: 1, y: 0, transition: spring.gentle }}
          exit={{ opacity: 0, ...offset(8), transition: { duration: 0.15 } }}
          style={placement === "above-composer" ? ABOVE_COMPOSER : {}}
          className={cn(
            "absolute right-4 z-30 flex w-[min(20rem,calc(100%-2rem))] flex-col gap-3.5 rounded-card border border-edge bg-menu p-4 shadow-menu",
            placement === "corner" && "bottom-4",
          )}
        >
          <div className="flex flex-col gap-1">
            <p className="text-label leading-snug font-medium text-fg">Enable Scuttle skills?</p>
            <p className="text-meta leading-relaxed text-fg-muted">
              Turn on built-in workflows like <code className="font-mono text-fg">/scuttle:go</code>
              . Change anytime in Settings.
            </p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onDismiss}>
              Not now
            </Button>
            <Button variant="primary" size="sm" onClick={onEnable}>
              Enable
            </Button>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

export function SkillsOptInPrompt() {
  const settings = useWorkspaceSelector((state) => state.skillSettings);
  const placement = useRouterState({
    select: (state) => skillsToastPlacement(state.location.pathname),
  });
  const { updateSkillSettings } = useWorkspaceActions();
  const resolve = (input: UpdateSkillSettingsInput) => {
    void updateSkillSettings(input).catch(() => undefined);
  };

  return (
    <SkillsOptInToast
      visible={shouldShowSkillsOptIn(settings) && placement !== null}
      placement={placement ?? "corner"}
      onEnable={() => resolve({ enabled: true, optInPromptResolved: true })}
      onDismiss={() => resolve({ optInPromptResolved: true })}
    />
  );
}
