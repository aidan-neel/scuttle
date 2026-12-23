import { Dialog } from "@base-ui/react/dialog";
import { Check as CheckIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { BotIdenticonPicker, BotIdenticonPreview } from "@/components/ui/BotIdenticonPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogBody,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { focusLeft, focusWhenMounted } from "@/lib/editorReturnFocus.ts";
import { isSelfEnvironment } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { AddProjectDialog } from "./AddProjectDialog.tsx";
import { agentComposerId } from "./AppShell.tsx";
import { CreateAgentSettings } from "./CreateAgentSettings.tsx";
import { type CreateAgentDraft, useCreateAgentDraft } from "./useCreateAgentDraft.ts";

type CreatePhase =
  | { readonly kind: "idle" }
  | { readonly kind: "creating" }
  | { readonly kind: "created"; readonly agentId: Agent["id"] };

const CREATED_HOLD_MS = 750;
const MAX_NAME_LENGTH = 24;

interface CreateAgentDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly createdHoldMs?: number;
}

export function CreateAgentDialog({
  open,
  onOpenChange,
  createdHoldMs = CREATED_HOLD_MS,
}: CreateAgentDialogProps) {
  const { createAgent, ensureScratchProject } = useWorkspaceActions();
  const navigate = useNavigate();
  const draft = useCreateAgentDraft();
  const nameRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [addFolderOpen, setAddFolderOpen] = useState(false);
  const [phase, setPhase] = useState<CreatePhase>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const createdAgentId = phase.kind === "created" ? phase.agentId : null;

  useEffect(() => {
    if (createdAgentId === null) return;
    const timer = setTimeout(async () => {
      const leaving = popupRef.current;
      onOpenChange(false);
      await navigate({ to: "/bots/$agentId", params: { agentId: createdAgentId } });
      focusWhenMounted(agentComposerId(createdAgentId), leaving);
    }, createdHoldMs);
    return () => clearTimeout(timer);
  }, [createdAgentId, createdHoldMs]);

  const reset = () => {
    draft.reset();
    setPhase({ kind: "idle" });
    setError(null);
  };

  // A created agent's composer takes focus once its page mounts, so the close skips New agent.
  const finalFocus = () => createdAgentId === null && !focusLeft(popupRef.current);

  const requestOpenChange = (next: boolean) => {
    if (phase.kind !== "idle" && !next) return;
    onOpenChange(next);
  };

  const create = async () => {
    if (phase.kind !== "idle") return;
    setPhase({ kind: "creating" });
    setError(null);
    try {
      const environmentId = draft.environment?.id ?? null;
      const owner = draft.project ?? (await ensureScratchProject(environmentId));
      const agent = await createAgent({
        projectId: owner.id,
        name: draft.name,
        avatar: draft.avatar,
        runtime: draft.runtime,
        modelSelection: draft.modelSelection,
        environmentId,
        startOnboarding: true,
      });
      setPhase({ kind: "created", agentId: agent.id });
    } catch (cause) {
      setError(describeApiError(cause, "Could not create the agent."));
      setPhase({ kind: "idle" });
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={requestOpenChange}
      onExitComplete={reset}
      initialFocus={nameRef}
      finalFocus={finalFocus}
      popupRef={popupRef}
      className="top-[15dvh] max-h-[calc(85dvh-1rem)] w-[min(28.25rem,calc(100vw-2rem))]"
    >
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Dialog.Title className="sr-only">Create an agent</Dialog.Title>
        <DialogCloseButton />

        <DialogBody>
          <div className="flex items-center gap-5 pt-11 pr-4 pb-6 pl-5">
            <BotIdenticonPreview avatar={draft.avatar} />
            <div className="min-w-0 flex-1">
              <input
                ref={nameRef}
                value={draft.typedName}
                onChange={(event) => draft.setName(event.target.value)}
                onFocus={(event) => event.target.select()}
                placeholder={draft.fallbackName}
                aria-label="Agent name"
                autoComplete="off"
                spellCheck={false}
                maxLength={MAX_NAME_LENGTH}
                className="h-9 w-full rounded-control bg-fg/5 px-3 text-[1rem] font-medium tracking-[-0.01em] text-fg caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint hover:bg-fg/7 focus-visible:bg-fg/7"
              />
              <BotIdenticonPicker
                value={draft.avatar}
                onChange={draft.setAvatar}
                className="mt-2.5 justify-between"
              />
            </div>
          </div>

          <MissingFolderAlert draft={draft} />
          <CreateAgentSettings
            draft={draft}
            onAddFolder={() => setAddFolderOpen(true)}
            onOpenSettings={() => onOpenChange(false)}
          />
        </DialogBody>

        <DialogFooter>
          <div className="min-w-0 flex-1">{error !== null && <DialogAlert message={error} />}</div>
          <Button
            type="button"
            tabIndex={0}
            variant="ghost"
            size="dialog"
            disabled={phase.kind !== "idle"}
            onClick={() => requestOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            tabIndex={0}
            variant="primary"
            size="dialog"
            disabled={phase.kind === "creating"}
            className="px-3.5"
          >
            <SubmitLabel phase={phase.kind} />
          </Button>
        </DialogFooter>
      </form>
      <AddProjectDialog
        open={addFolderOpen}
        onOpenChange={setAddFolderOpen}
        onAdded={(added) => draft.setProject(added.id)}
      />
    </DialogShell>
  );
}

function MissingFolderAlert({ draft }: { readonly draft: CreateAgentDraft }) {
  const machine = useLocalMachine();
  const onLocalMachine =
    draft.environment === null || isSelfEnvironment(machine, draft.environment.id);
  if (draft.project?.folderMissing !== true || !onLocalMachine) return null;

  return (
    <div className="px-5 pb-3">
      <DialogAlert
        wrap
        message={`${draft.project.path} isn’t on ${machine.label}. Pick the machine that has it.`}
      />
    </div>
  );
}

function SubmitLabel({ phase }: { readonly phase: CreatePhase["kind"] }) {
  if (phase === "created") {
    return (
      <>
        <Icon icon={CheckIcon} className="motion-safe:animate-check-pop" />
        Created
      </>
    );
  }

  return (
    <>
      {phase === "creating" && <DotSpinner variant="working" label="Creating" />}
      Create agent
    </>
  );
}
