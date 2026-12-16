import { Dialog } from "@base-ui/react/dialog";
import { Check as CheckIcon, ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, BotAvatar, ModelSelection, ThreadRuntime } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { useLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import { MoveEnvironmentPicker } from "@/components/environment/MoveEnvironmentPicker.tsx";
import { RUNTIMES } from "@/components/home/ComposerContextBar.tsx";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogBody,
  DialogCloseButton,
  DialogFooter,
  DialogSettingRow,
  DialogSettings,
  DialogShell,
} from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticonPicker, BotIdenticonPreview } from "@/components/ui/BotIdenticonPicker.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { Picker, PillLabel, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { heightReveal, spring } from "@/lib/motion.ts";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AgentMemoriesSection } from "./AgentMemoriesSection.tsx";
import { GlobalAgentContextCard } from "./GlobalAgentContextCard.tsx";

interface AgentProfileDialogProps {
  readonly agent: Agent | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRequestRemove?: (() => void) | undefined;
  readonly returnFocus: OpenerReturnFocus;
}

type SavePhase = "idle" | "saving" | "saved";

const SAVED_HOLD_MS = 650;

const sameModel = (a: ModelSelection, b: ModelSelection) =>
  a.providerId === b.providerId && a.model === b.model && a.effort === b.effort;

const changeLabel = (count: number) => `${count} unsaved change${count === 1 ? "" : "s"}`;

export const crewThreadLabel = (count: number) => `${count} thread${count === 1 ? "" : "s"}`;

export const modelStackSummary = (enabled: boolean, overrideCount: number, projectName: string) => {
  const overrides = `override${overrideCount === 1 ? "" : "s"}`;
  if (!enabled) {
    const label = overrideCount > 0 ? `Off (${overrideCount} saved ${overrides})` : "Off";
    return { inactive: true, label };
  }

  const label = overrideCount > 0 ? `${overrideCount} ${overrides}` : `Inherits ${projectName}`;
  return { inactive: false, label };
};

function ProfileForm({
  agent,
  onClose,
  onRequestRemove,
}: {
  readonly agent: Agent;
  readonly onClose: () => void;
  readonly onRequestRemove: (() => void) | undefined;
}) {
  const navigate = useNavigate();
  const still = useReducedMotion() === true;
  const providers = useWorkspaceSelector((s) => s.providers);
  const modelTiers = useWorkspaceSelector((s) => s.modelTiers);
  const { updateAgent } = useWorkspaceActions();
  const primaryThread = useWorkspaceSelector((s) =>
    s.threads.find((thread) => thread.id === agent.primaryThreadId),
  );
  const [linked] = useLinkedEnvironments(true);
  const crewCount = useWorkspaceSelector(
    (s) => new Set(s.agentWork[agent.id]?.delegations.map((d) => d.childThreadId)).size,
  );
  const modelStack = modelStackSummary(
    modelTiers.enabled,
    Object.keys(modelTiers.agents[agent.id] ?? {}).length,
    agent.projectName,
  );
  const savedAvatar = botAvatarFor(agent);
  const [name, setName] = useState(agent.name);
  const [avatar, setAvatar] = useState<BotAvatar>(savedAvatar);
  const [runtime, setRuntime] = useState<ThreadRuntime>(agent.runtime);
  const [modelSelection, setModelSelection] = useState<ModelSelection>(agent.modelSelection);
  const [phase, setPhase] = useState<SavePhase>("idle");
  const [error, setError] = useState<string | null>(null);

  const trimmedName = name.trim();
  const nameChanged = trimmedName !== agent.name;
  const avatarChanged = avatar.shape !== savedAvatar.shape || avatar.color !== savedAvatar.color;
  const runtimeChanged = runtime !== agent.runtime;
  const modelChanged = !sameModel(modelSelection, agent.modelSelection);
  const changeCount = [nameChanged, avatarChanged, runtimeChanged, modelChanged].filter(
    Boolean,
  ).length;
  const dirty = changeCount > 0;
  const busy = phase !== "idle";
  const showFooter = dirty || busy || error !== null || onRequestRemove !== undefined;

  useEffect(() => {
    if (phase !== "saved") return;
    const timer = setTimeout(onClose, SAVED_HOLD_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  const revert = () => {
    setName(agent.name);
    setAvatar(savedAvatar);
    setRuntime(agent.runtime);
    setModelSelection(agent.modelSelection);
    setError(null);
  };

  const save = async () => {
    if (busy || trimmedName.length === 0) return;
    if (!dirty) {
      onClose();
      return;
    }
    setPhase("saving");
    setError(null);
    try {
      await updateAgent(agent.id, {
        name: trimmedName,
        avatar,
        runtime,
        modelSelection,
        modelStack: { ...agent.modelStack, agent: modelSelection },
      });
      setPhase("saved");
    } catch (cause) {
      setError(describeApiError(cause, "Could not update the agent."));
      setPhase("idle");
    }
  };

  const purpose = agent.purpose.trim();

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Dialog.Title className="sr-only">Agent profile</Dialog.Title>
      <DialogCloseButton />

      <div className="flex shrink-0 flex-col items-center px-8 pt-11 pb-7">
        <BotIdenticonPreview avatar={avatar} />
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={agent.name}
          aria-label="Agent name"
          spellCheck={false}
          className="mt-3 w-full rounded-control bg-transparent px-2 py-0.5 text-center text-[1.375rem] leading-7 font-semibold tracking-[-0.02em] text-fg caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint hover:bg-fg/3 focus-visible:bg-fg/4"
        />
        {purpose.length > 0 && (
          <p
            title={purpose}
            className="line-clamp-3 max-w-[21.25rem] pt-1 text-center text-label text-fg-muted"
          >
            {purpose}
          </p>
        )}
      </div>

      <DialogBody>
        <BotIdenticonPicker value={avatar} onChange={setAvatar} className="px-6 pb-5" />
        <DialogSettings className={showFooter ? "pb-1.5" : "pb-3"}>
          <DialogSettingRow label="Project">
            <span
              className="flex h-7 min-w-0 items-center gap-[0.4375rem] px-2 text-label text-fg"
              title={agent.projectPath}
            >
              <Identicon name={agent.projectName} size="sm" className="size-3.5" />
              <span className="truncate">{agent.projectName}</span>
            </span>
          </DialogSettingRow>
          {primaryThread !== undefined && (
            <DialogSettingRow label="Environment">
              <MoveEnvironmentPicker
                subject={{ kind: "bot", agent, thread: primaryThread }}
                linked={linked}
                onOpenSettings={onClose}
                className="max-w-60"
              />
            </DialogSettingRow>
          )}
          <DialogSettingRow label="Runtime" dirty={runtimeChanged}>
            <Picker
              label="Runtime"
              value={runtime}
              options={RUNTIMES}
              onValueChange={setRuntime}
              variant="field"
            />
          </DialogSettingRow>
          <DialogSettingRow label="Model" dirty={modelChanged}>
            <ModelPicker
              providers={providers}
              selection={modelSelection}
              onChange={setModelSelection}
              align="end"
              variant="field"
            />
          </DialogSettingRow>
          <DialogSettingRow label="Model stack">
            <button
              type="button"
              tabIndex={0}
              className={pillTriggerClass(
                modelStack.inactive ? "text-fg-muted" : undefined,
                "field",
              )}
              onClick={() => {
                onClose();
                void navigate({
                  to: "/settings/$section",
                  params: { section: "stack" },
                  search: { scope: "agent", agentId: agent.id },
                });
              }}
            >
              <PillLabel>{modelStack.label}</PillLabel>
              <Icon icon={ChevronRightIcon} className="size-[0.6875rem] text-fg-faint" />
            </button>
          </DialogSettingRow>
          <DialogSettingRow label="Crew">
            <span className="flex h-7 items-center px-2 text-label text-fg tabular-nums">
              {crewThreadLabel(crewCount)}
            </span>
          </DialogSettingRow>
          <GlobalAgentContextCard agent={agent} />
          <AgentMemoriesSection agentId={agent.id} />
        </DialogSettings>
      </DialogBody>

      <AnimatePresence initial={false}>
        {showFooter && (
          <motion.div
            key="footer"
            {...heightReveal}
            transition={still ? { duration: 0 } : spring.snappy}
            className="shrink-0 overflow-hidden"
          >
            <DialogFooter>
              {onRequestRemove !== undefined && (
                <Button
                  type="button"
                  variant="destructive"
                  size="dialog"
                  disabled={busy}
                  onClick={() => {
                    onClose();
                    onRequestRemove();
                  }}
                >
                  Remove agent
                </Button>
              )}
              <div className="min-w-0 flex-1">
                {error !== null ? (
                  <DialogAlert message={error} />
                ) : (
                  changeCount > 0 && (
                    <span className="text-label text-fg-muted">{changeLabel(changeCount)}</span>
                  )
                )}
              </div>
              {dirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="dialog"
                  disabled={busy}
                  onClick={revert}
                >
                  Cancel
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                size="dialog"
                disabled={
                  trimmedName.length === 0 || phase === "saving" || (!dirty && phase === "idle")
                }
                className="px-3.5"
              >
                {phase === "saved" ? (
                  <>
                    <Icon
                      icon={CheckIcon}
                      className="text-on-primary motion-safe:animate-check-pop"
                    />
                    Saved
                  </>
                ) : (
                  "Save"
                )}
              </Button>
            </DialogFooter>
          </motion.div>
        )}
      </AnimatePresence>
    </form>
  );
}

export function AgentProfileDialog({
  agent,
  open,
  onOpenChange,
  onRequestRemove,
  returnFocus,
}: AgentProfileDialogProps) {
  return (
    <DialogShell
      open={open && agent !== null}
      onOpenChange={onOpenChange}
      popupRef={returnFocus.popupRef}
      finalFocus={returnFocus.finalFocus}
      className="top-[15vh] max-h-[calc(85vh-1.5rem)] w-[min(28.25rem,calc(100vw-2rem))]"
    >
      {agent !== null && (
        <ProfileForm
          key={agent.id}
          agent={agent}
          onClose={() => onOpenChange(false)}
          onRequestRemove={onRequestRemove}
        />
      )}
    </DialogShell>
  );
}
