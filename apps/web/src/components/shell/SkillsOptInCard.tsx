import { Sparkles as SparklesIcon } from "@mynaui/icons-react";
import type { UpdateSkillSettingsInput } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { spring } from "@/lib/motion";
import { shouldShowSkillsOptIn } from "@/lib/skillSettings.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export function SkillsOptInCard({
  visible,
  onEnable,
  onDismiss,
}: {
  readonly visible: boolean;
  readonly onEnable: () => void;
  readonly onDismiss: () => void;
}) {
  const still = useReducedMotion() === true;
  const collapsed = still ? { opacity: 0 } : { opacity: 0, height: 0 };

  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.div
          initial={collapsed}
          animate={{ opacity: 1, height: "auto", transition: spring.smooth }}
          exit={{ ...collapsed, transition: { duration: 0.15 } }}
          className="shrink-0 overflow-hidden"
        >
          <section
            aria-label="Skills"
            className="mt-2 flex gap-2 rounded-row bg-fg/[0.04] p-3 shadow-[inset_0_0_0_1px_var(--color-edge)]"
          >
            <Icon icon={SparklesIcon} className="mt-px size-3.5 shrink-0 text-fg-muted" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="text-label leading-snug font-medium text-fg">Enable Scuttle skills?</p>
              <p className="text-meta leading-normal text-fg-muted">
                Built-in workflows like <code className="font-mono text-fg">/scuttle:go</code>.
                Change anytime in Settings.
              </p>
              <div className="mt-2.5 flex items-center gap-1.5">
                <Button variant="primary" size="sm" onClick={onEnable}>
                  Enable
                </Button>
                <Button variant="ghost" size="sm" onClick={onDismiss}>
                  Not now
                </Button>
              </div>
            </div>
          </section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function SkillsOptInPrompt() {
  const settings = useWorkspaceSelector((state) => state.skillSettings);
  const { updateSkillSettings } = useWorkspaceActions();
  const resolve = (input: UpdateSkillSettingsInput) => {
    void updateSkillSettings(input).catch(() => undefined);
  };

  return (
    <SkillsOptInCard
      visible={shouldShowSkillsOptIn(settings)}
      onEnable={() => resolve({ enabled: true, optInPromptResolved: true })}
      onDismiss={() => resolve({ optInPromptResolved: true })}
    />
  );
}
