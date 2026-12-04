import type { UpdateSkillSettingsInput } from "@scuttle/contracts";
import { useRouterState } from "@tanstack/react-router";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/Button.tsx";
import { spring } from "@/lib/motion";
import { isSettingsPath } from "@/lib/settingsReturn.ts";
import { shouldShowSkillsOptIn } from "@/lib/skillSettings.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export function SkillsOptInToast({
  visible,
  onEnable,
  onDismiss,
}: {
  readonly visible: boolean;
  readonly onEnable: () => void;
  readonly onDismiss: () => void;
}) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.section
          aria-label="Skills"
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0, transition: spring.gentle }}
          exit={{ opacity: 0, y: -8, transition: { duration: 0.15 } }}
          className="fixed top-25 right-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-3 rounded-card bg-menu p-3.5 shadow-menu md:top-16"
        >
          <div className="space-y-1">
            <p className="text-label font-medium text-fg">
              Use these skills to increase your productivity
            </p>
            <p className="text-label leading-[1.45] text-fg-muted">
              Built-in playbooks like <code className="font-mono">/scuttle:go</code> that agents
              follow step by step. You can turn them off in Settings.
            </p>
          </div>
          <div className="flex justify-end gap-1.5">
            <Button variant="quiet" size="sm" onClick={onDismiss}>
              Dismiss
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
  const onSettings = useRouterState({ select: (state) => isSettingsPath(state.location.pathname) });
  const { updateSkillSettings } = useWorkspaceActions();
  const resolve = (input: UpdateSkillSettingsInput) => {
    void updateSkillSettings(input).catch(() => undefined);
  };

  return (
    <SkillsOptInToast
      visible={shouldShowSkillsOptIn(settings) && !onSettings}
      onEnable={() => resolve({ enabled: true, optInPromptResolved: true })}
      onDismiss={() => resolve({ optInPromptResolved: true })}
    />
  );
}
