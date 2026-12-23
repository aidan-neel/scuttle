import { Dialog } from "@base-ui/react/dialog";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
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
import {
  NO_PROJECT_VALUE,
  projectPickerOptions,
  RUNTIMES,
} from "@/components/home/ComposerContextBar.tsx";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { resolveNewThreadTarget } from "@/components/home/newThreadTarget.ts";
import { BotIdenticonPicker, BotIdenticonPreview } from "@/components/ui/BotIdenticonPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogBody,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
} from "@/components/ui/DialogShell.tsx";
import { BOT_DITHER_PALETTES, type WorkerMotif } from "@/components/ui/ditherPixels.ts";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { focusLeft, focusWhenMounted } from "@/lib/editorReturnFocus.ts";
import { isSelfEnvironment } from "@/lib/localMachine.ts";
import { useEnvironmentProviders } from "@/lib/useEnvironmentProviders.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AddProjectDialog } from "./AddProjectDialog.tsx";
import { agentComposerId } from "./AppShell.tsx";

type CreatePhase =
  | { readonly kind: "idle" }
  | { readonly kind: "creating" }
  | { readonly kind: "created"; readonly agentId: Agent["id"] };

type RoleId = "explorer" | "builder" | "tester" | "reviewer";

const ROLES: ReadonlyArray<{
  readonly id: RoleId;
  readonly name: string;
  readonly motif: WorkerMotif;
  readonly purpose: string;
}> = [
  {
    id: "explorer",
    name: "Explorer",
    motif: "ring",
    purpose: "Answer questions about the code. Trace how things work and leave the files alone.",
  },
  {
    id: "builder",
    name: "Builder",
    motif: "blocks",
    purpose: "Build features and fix bugs. Test every change, then open a pull request.",
  },
  {
    id: "tester",
    name: "Tester",
    motif: "diamond",
    purpose: "Keep the tests fast and honest. Track down flaky ones and cover whatever breaks.",
  },
  {
    id: "reviewer",
    name: "Reviewer",
    motif: "frame",
    purpose:
      "Read every pull request before I do. Point out real problems and skip matters of taste.",
  },
];

const PRESET_PURPOSES = new Set(ROLES.map((r) => r.purpose));
const DEFAULT_ROLE: RoleId = "builder";
const DEFAULT_PURPOSE = ROLES[1]!.purpose;
const CREATED_HOLD_MS = 750;
const UNLIT_MOTIF = "#8a8a8a";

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
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const { createAgent, ensureScratchProject } = useWorkspaceActions();
  const navigate = useNavigate();
  const nameRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [name, setName] = useState("");
  const [avatarSeed, setAvatarSeed] = useState(() => crypto.randomUUID());
  const [avatarChoice, setAvatarChoice] = useState<BotAvatar | null>(null);
  const [role, setRole] = useState<RoleId>(DEFAULT_ROLE);
  const [purpose, setPurpose] = useState(DEFAULT_PURPOSE);
  const [projectChoice, setProjectChoice] = useState<ProjectId | typeof NO_PROJECT_VALUE | null>(
    null,
  );
  const [runtimeChoice, setRuntime] = useState<ThreadRuntime>("local");
  const [environmentChoice, setEnvironmentChoice] = useState<EnvironmentBinding | null>();
  const [linked] = useLinkedEnvironments(open);
  const [modelChoice, setModelChoice] = useState<ModelSelection | null>(null);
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
  const { providers, defaultModelSelection } = useEnvironmentProviders(environment?.id ?? null);
  const machine = useLocalMachine();
  const onLocalMachine = environment === null || isSelfEnvironment(machine, environment.id);
  const runtime = environment === null && !scratch ? runtimeChoice : "local";
  const modelSelection = modelChoice ?? defaultModelSelection;
  const fallbackName =
    target.kind === "project" ? formatAgentName(target.project.name, "Agent") : "Agent";
  const finalName = name.trim().length > 0 ? name.trim() : fallbackName;
  const avatar = avatarChoice ?? deriveBotAvatar(avatarSeed);
  const accent = BOT_DITHER_PALETTES[avatar.color].accent;

  const selectRole = (next: unknown) => {
    const entry = ROLES.find((r) => r.id === next);
    if (entry === undefined) return;
    setRole(entry.id);
    if (purpose.trim() === "" || PRESET_PURPOSES.has(purpose)) {
      setPurpose(entry.purpose);
    }
  };

  const reset = () => {
    setName("");
    setAvatarSeed(crypto.randomUUID());
    setAvatarChoice(null);
    setRole(DEFAULT_ROLE);
    setPurpose(DEFAULT_PURPOSE);
    setProjectChoice(null);
    setRuntime("local");
    setEnvironmentChoice(undefined);
    setModelChoice(null);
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
      className="inset-y-0 my-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(30rem,calc(100vw-2rem))]"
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
          <div className="relative px-2 pt-2">
            <DialogCloseButton />

            <div className="flex flex-col items-center pt-7 pb-5">
              <BotIdenticonPreview avatar={avatar} watching />
              <input
                ref={nameRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                onFocus={(event) => event.target.select()}
                placeholder={fallbackName}
                aria-label="Agent name"
                spellCheck={false}
                maxLength={24}
                className="mt-4 h-10 w-60 rounded-control bg-raised/70 px-3 text-center text-[1.25rem] font-medium tracking-[-0.014em] text-fg caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint hover:bg-raised focus-visible:bg-raised focus-visible:shadow-focus"
              />
              <BotIdenticonPicker value={avatar} onChange={setAvatarChoice} className="mt-3" />
            </div>

            {target.kind === "project" &&
              target.project.folderMissing === true &&
              onLocalMachine && (
                <p role="alert" className="px-3 pb-2 text-meta text-pretty text-danger">
                  {target.project.path} isn’t on {machine.label}. Pick the machine that has it.
                </p>
              )}

            <div className="rounded-[0.75rem] bg-panel p-1">
              <RadioGroup
                aria-label="Role"
                value={role}
                onValueChange={selectRole}
                className="grid grid-cols-4 gap-1"
              >
                {ROLES.map((entry) => {
                  const active = entry.id === role;
                  return (
                    <Radio.Root
                      key={entry.id}
                      value={entry.id}
                      className={cn(
                        "flex h-[4.75rem] cursor-pointer flex-col items-center justify-center gap-2 rounded-control text-label outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
                        active
                          ? "bg-raised font-medium text-fg"
                          : "text-fg-muted hover:bg-fg/4 hover:text-fg-secondary",
                      )}
                    >
                      <WorkerMotifMark
                        motif={entry.motif}
                        cell={2}
                        color={active ? accent : UNLIT_MOTIF}
                        className="size-[1.375rem] bg-transparent"
                      />
                      <span>{entry.name}</span>
                    </Radio.Root>
                  );
                })}
              </RadioGroup>

              <textarea
                aria-label={`What ${finalName} does`}
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
                placeholder="What should it do?"
                rows={2}
                className="block min-h-[4.25rem] w-full resize-none bg-transparent px-3 pt-3 pb-2 text-label leading-relaxed text-fg-secondary outline-none placeholder:text-fg-faint"
              />

              <div className="flex flex-wrap items-center gap-1 px-1 pb-1">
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
                  variant="bare"
                  className="max-w-36"
                />
                <Picker
                  label="Runtime"
                  value={runtime}
                  options={RUNTIMES}
                  onValueChange={setRuntime}
                  disabled={environment !== null || scratch}
                  variant="bare"
                />
                {(environment !== null ||
                  (linked.kind === "ready" && linked.environments.length > 0)) && (
                  <EnvironmentPicker
                    value={environment}
                    onValueChange={setEnvironmentChoice}
                    linked={linked}
                    onOpenSettings={() => onOpenChange(false)}
                    variant="bare"
                    side="top"
                    className="max-w-36"
                  />
                )}
                <span className="ml-auto">
                  <ModelPicker
                    providers={providers}
                    selection={modelSelection}
                    onChange={setModelChoice}
                    align="end"
                    variant="bare"
                  />
                </span>
              </div>
            </div>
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
            variant="keycap"
            size="dialog"
            disabled={phase.kind === "creating"}
            className="px-3.5"
          >
            {phase.kind === "created" ? (
              <>
                <Icon
                  icon={CheckIcon}
                  className="text-(--keycap-fg) motion-safe:animate-check-pop"
                />
                Created
              </>
            ) : (
              <>
                {phase.kind === "creating" && <DotSpinner variant="working" label="Creating" />}
                Create agent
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
