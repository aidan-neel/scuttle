import { Dialog } from "@base-ui/react/dialog";
import { Check as CheckIcon, Plus as PlusIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  Agent,
  BotAvatar,
  EnvironmentBinding,
  ModelSelection,
  ThreadRuntime,
} from "@scuttle/contracts";
import { formatAgentName } from "@scuttle/shared/agentName";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import type { ProjectId } from "@scuttle/shared/ids";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { EnvironmentPicker } from "@/components/environment/EnvironmentPicker.tsx";
import { useLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import { isSelfEnvironment } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import {
  NO_PROJECT_VALUE,
  projectPickerOptions,
  RUNTIMES,
} from "@/components/home/ComposerContextBar.tsx";
import { resolveNewThreadTarget } from "@/components/home/newThreadTarget.ts";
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
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticonPicker, BotIdenticonPreview } from "@/components/ui/BotIdenticonPicker.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { focusLeft, focusWhenMounted } from "@/lib/editorReturnFocus.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AddProjectDialog } from "./AddProjectDialog.tsx";
import { agentComposerId } from "./AppShell.tsx";

type CreatePhase =
  | { readonly kind: "idle" }
  | { readonly kind: "creating" }
  | { readonly kind: "created"; readonly agentId: Agent["id"] };

const CREATED_HOLD_MS = 750;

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
  const projects = useWorkspaceSelector((s) => s.projects);
  const providers = useWorkspaceSelector((s) => s.providers);
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const defaultModelSelection = useWorkspaceSelector((s) => s.defaultModelSelection);
  const { createAgent, ensureScratchProject } = useWorkspaceActions();
  const navigate = useNavigate();
  const nameRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [name, setName] = useState("");
  const [avatarSeed, setAvatarSeed] = useState(() => crypto.randomUUID());
  const [avatarChoice, setAvatarChoice] = useState<BotAvatar | null>(null);
  const [projectChoice, setProjectChoice] = useState<ProjectId | typeof NO_PROJECT_VALUE | null>(
    null,
  );
  const [runtimeChoice, setRuntime] = useState<ThreadRuntime>("local");
  const [environmentChoice, setEnvironmentChoice] = useState<EnvironmentBinding | null>();
  const [linked] = useLinkedEnvironments(open);
  const [modelChoice, setModelChoice] = useState<ModelSelection | null>(null);
  const [useGlobalContext, setUseGlobalContext] = useState(false);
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

  const target = resolveNewThreadTarget({
    projects,
    selectedProjectId:
      projectChoice === NO_PROJECT_VALUE ? null : (projectChoice ?? selectedProjectId),
    scratchChosen: projectChoice === NO_PROJECT_VALUE,
  });
  const scratch = target.kind === "scratch";
  const project = target.project;
  const environment =
    environmentChoice === undefined ? (project?.environment ?? null) : environmentChoice;
  const machine = useLocalMachine();
  const onLocalMachine = environment === null || isSelfEnvironment(machine, environment.id);
  const runtime = environment === null && !scratch ? runtimeChoice : "local";
  const modelSelection = modelChoice ?? defaultModelSelection;
  const fallbackName =
    target.kind === "project" ? formatAgentName(target.project.name, "Agent") : "Agent";
  const finalName = name.trim().length > 0 ? name.trim() : fallbackName;
  const avatar = avatarChoice ?? deriveBotAvatar(avatarSeed);

  const reset = () => {
    setName("");
    setAvatarSeed(crypto.randomUUID());
    setAvatarChoice(null);
    setProjectChoice(null);
    setRuntime("local");
    setEnvironmentChoice(undefined);
    setModelChoice(null);
    setUseGlobalContext(false);
    setPhase({ kind: "idle" });
    setError(null);
  };

  // A created bot's composer takes focus once its page mounts, so the close skips New bot.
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
      const owner =
        target.kind === "project"
          ? target.project
          : await ensureScratchProject(environment?.id ?? null);
      const agent = await createAgent({
        projectId: owner.id,
        name: finalName,
        avatar,
        runtime,
        modelSelection,
        useGlobalContext,
        environmentId: environment?.id ?? null,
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
      className="inset-y-0 my-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(28.25rem,calc(100vw-2rem))]"
    >
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Dialog.Title className="sr-only">Create an agent</Dialog.Title>
        <DialogBody>
          <div className="relative">
            <DialogCloseButton />

            <div className="flex flex-col items-center px-8 pt-11 pb-7">
              <BotIdenticonPreview avatar={avatar} />
              <input
                ref={nameRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={fallbackName}
                aria-label="Agent name"
                spellCheck={false}
                className="mt-3 w-full rounded-control bg-transparent px-2 py-0.5 text-center text-[1.375rem] leading-7 font-semibold tracking-[-0.02em] text-fg caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint hover:bg-fg/3 focus-visible:bg-fg/4"
              />
              <BotIdenticonPicker value={avatar} onChange={setAvatarChoice} className="mt-5" />
            </div>

            <DialogSettings className="pb-1.5">
              <DialogSettingRow label="Project">
                <Picker
                  label="Project"
                  value={target.kind === "project" ? target.project.id : NO_PROJECT_VALUE}
                  options={projectPickerOptions(projects, "size-3.5")}
                  onValueChange={(id) => {
                    setProjectChoice(id);
                    setEnvironmentChoice(undefined);
                  }}
                  action={{
                    label: "Add folder…",
                    icon: PlusIcon,
                    onSelect: () => setAddFolderOpen(true),
                  }}
                  variant="field"
                  className="max-w-60"
                />
              </DialogSettingRow>
              <DialogSettingRow label="Environment">
                <EnvironmentPicker
                  value={environment}
                  onValueChange={setEnvironmentChoice}
                  linked={linked}
                  onOpenSettings={() => onOpenChange(false)}
                  side="top"
                  className="max-w-60"
                />
              </DialogSettingRow>
              {target.kind === "project" &&
                target.project.folderMissing === true &&
                onLocalMachine && (
                  <p role="alert" className="px-1 text-meta text-pretty text-danger">
                    {target.project.path} isn’t on {machine.label}. Pick the machine that has it.
                  </p>
                )}
              <DialogSettingRow label="Runtime">
                <Picker
                  label="Runtime"
                  value={runtime}
                  options={RUNTIMES}
                  onValueChange={setRuntime}
                  disabled={environment !== null || scratch}
                  variant="field"
                />
              </DialogSettingRow>
              <DialogSettingRow label="Model">
                <ModelPicker
                  providers={providers}
                  selection={modelSelection}
                  onChange={setModelChoice}
                  align="end"
                  variant="field"
                />
              </DialogSettingRow>
              <DialogSettingRow label="Global context">
                <Switch
                  checked={useGlobalContext}
                  onCheckedChange={setUseGlobalContext}
                  aria-label="Global Scuttle Context"
                />
              </DialogSettingRow>
            </DialogSettings>
          </div>
        </DialogBody>

        <DialogFooter>
          <div className="min-w-0 flex-1">{error !== null && <DialogAlert message={error} />}</div>
          <Button
            type="button"
            variant="ghost"
            size="dialog"
            disabled={phase.kind !== "idle"}
            onClick={() => requestOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="dialog"
            disabled={phase.kind === "creating"}
            className="px-3.5"
          >
            {phase.kind === "created" ? (
              <>
                <Icon icon={CheckIcon} className="text-on-primary motion-safe:animate-check-pop" />
                Created
              </>
            ) : (
              <>
                {phase.kind === "creating" && <DotSpinner variant="working" label="Creating" />}
                Create an agent
              </>
            )}
          </Button>
        </DialogFooter>
      </form>
      <AddProjectDialog
        open={addFolderOpen}
        onOpenChange={setAddFolderOpen}
        onAdded={(added) => setProjectChoice(added.id)}
      />
    </DialogShell>
  );
}
