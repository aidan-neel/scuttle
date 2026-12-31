import type {
  AgentKind,
  BotAvatar,
  EnvironmentBinding,
  ModelSelection,
  Project,
  ThreadRuntime,
} from "@scuttle/contracts";
import { formatAgentName } from "@scuttle/shared/agentName";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import type { ProjectId } from "@scuttle/shared/ids";
import { useState } from "react";
import { NO_PROJECT_VALUE } from "@/components/home/ComposerContextBar.tsx";
import { resolveNewThreadTarget } from "@/components/home/newThreadTarget.ts";
import { withColor } from "@/components/ui/BotIdenticonPicker.tsx";
import { PICKER_BOT_COLORS } from "@/components/ui/ditherPixels.ts";
import { useEnvironmentProviders } from "@/lib/useEnvironmentProviders.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

type ProjectChoice = ProjectId | typeof NO_PROJECT_VALUE;

interface DraftChoices {
  readonly kind: AgentKind;
  readonly name: string;
  readonly avatar: BotAvatar;
  readonly project: ProjectChoice | null;
  readonly runtime: ThreadRuntime;
  /** Undefined follows the project's own machine. Null is this machine. */
  readonly environment: EnvironmentBinding | null | undefined;
  readonly model: ModelSelection | null;
  /** Retrying the same draft repeats this, so a create whose reply was lost isn't made twice. */
  readonly requestId: string;
}

/** A random face in a color the picker offers, so one swatch is always marked. */
const suggestAvatar = (): BotAvatar => {
  const color = PICKER_BOT_COLORS[Math.floor(Math.random() * PICKER_BOT_COLORS.length)];

  return withColor(deriveBotAvatar(crypto.randomUUID()), color);
};

const emptyChoices = (): DraftChoices => ({
  kind: "lead",
  name: "",
  avatar: suggestAvatar(),
  project: null,
  runtime: "local",
  environment: undefined,
  model: null,
  requestId: crypto.randomUUID(),
});

const ORCHESTRATOR_NAME = "Scuttle";

const nameForProject = (project: Project | null): string =>
  project === null ? "Agent" : formatAgentName(project.name, "Agent");

/** The new agent as it stands: what the user picked, with a default for everything they didn't. */
export function useCreateAgentDraft() {
  const projects = useWorkspaceSelector((s) => s.projects);
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const [choices, setChoices] = useState(emptyChoices);
  const change = (next: Partial<Omit<DraftChoices, "requestId">>) => {
    const requestId = crypto.randomUUID();
    setChoices((current) => ({ ...current, ...next, requestId }));
  };

  const target = resolveNewThreadTarget({
    projects,
    selectedProjectId:
      choices.project === NO_PROJECT_VALUE ? null : (choices.project ?? selectedProjectId),
    scratchChosen: choices.project === NO_PROJECT_VALUE,
  });
  const orchestrator = choices.kind === "orchestrator";
  const chosenEnvironment =
    choices.environment === undefined ? (target.project?.environment ?? null) : choices.environment;
  const environment = orchestrator ? null : chosenEnvironment;
  const { providers, defaultModelSelection } = useEnvironmentProviders(environment?.id ?? null);

  const project = !orchestrator && target.kind === "project" ? target.project : null;
  const canUseWorktree = environment === null && project !== null;
  const fallbackName = orchestrator ? ORCHESTRATOR_NAME : nameForProject(project);

  return {
    kind: choices.kind,
    projects,
    providers,
    project,
    environment,
    canUseWorktree,
    fallbackName,
    typedName: choices.name,
    name: choices.name.trim() || fallbackName,
    avatar: choices.avatar,
    runtime: canUseWorktree ? choices.runtime : "local",
    modelSelection: choices.model ?? defaultModelSelection,
    requestId: choices.requestId,

    setKind: (kind: AgentKind) => change({ kind }),
    setName: (name: string) => change({ name }),
    setAvatar: (avatar: BotAvatar) => change({ avatar }),
    setProject: (next: ProjectChoice) => change({ project: next, environment: undefined }),
    setRuntime: (runtime: ThreadRuntime) => change({ runtime }),
    setEnvironment: (next: EnvironmentBinding | null) => change({ environment: next }),
    setModel: (model: ModelSelection) => change({ model }),
    reset: () => setChoices(emptyChoices()),
  };
}

export type CreateAgentDraft = ReturnType<typeof useCreateAgentDraft>;
