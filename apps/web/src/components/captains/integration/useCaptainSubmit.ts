import type { CaptainFacet, ModelSelection, Thread } from "@scuttle/contracts";
import type { ComposerSubmitPayload } from "@/components/home/Composer.tsx";
import type { ComposerSubmitOutcome } from "@/components/home/ComposerBottomBar.tsx";
import { askAfter } from "../stream/askDrafts.ts";
import { useWorkMutation } from "../workApi.ts";
import { type CaptainCommand, parseCaptainCommand } from "./captainCommands.ts";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";
import { useThreadBranches } from "./useThreadBranches.ts";

const DEFAULT_WORKERS = 3;
const STARTED: ComposerSubmitOutcome = { kind: "started" };
const FAILED: ComposerSubmitOutcome = { kind: "failed" };

/** The Captain's own models, each once, or the thread's model when none are set. */
const swarmModels = (
  { defaultModelStack }: CaptainFacet,
  fallback: ModelSelection,
): ReadonlyArray<ModelSelection> => {
  const models = new Map(
    Object.values(defaultModelStack).map((seat) => [`${seat.providerId}/${seat.model}`, seat]),
  );
  return models.size > 0 ? [...models.values()] : [fallback];
};

/**
 * Handles what the composer sends before it becomes a message: `/side`, `/fork`, `/fork-summary`,
 * `/goal` and `/swarm`, or the typed answer to the open question. Null means send it as usual.
 */
export function useCaptainSubmit({
  thread,
  onError,
}: {
  readonly thread: Thread;
  readonly onError: (message: string) => void;
}) {
  const workbench = useCaptainWorkbench();
  const branches = useThreadBranches(thread);
  const mutate = useWorkMutation(thread.id);

  const fail = (message: string) => {
    onError(message);
    return FAILED;
  };

  const run = async (
    command: CaptainCommand,
    model: ModelSelection,
  ): Promise<ComposerSubmitOutcome> => {
    switch (command.kind) {
      case "invalid":
        return fail(command.message);
      case "side-chat":
        await branches.openSideChat({ prompt: command.prompt });
        return STARTED;
      case "fork":
        await branches.fork(command.summary, { prompt: command.prompt });
        return STARTED;
      case "goal": {
        const goal = await mutate((api) => api.createGoal(thread.id, command.goal));
        workbench?.openTab({ kind: "goals", goalId: goal.id });
        return STARTED;
      }
      case "swarm": {
        const { captain } = thread;
        if (captain === undefined) return fail("Make this thread a Captain first.");
        const { maxBudgetUsd, maxConcurrentCrew, maxTurns } = captain.limits;
        const suggested = Math.max(1, Math.min(DEFAULT_WORKERS, maxConcurrentCrew));
        const swarm = await mutate((api) =>
          api.proposeSwarm(thread.id, {
            pattern: command.pattern,
            title: command.title,
            brief: command.brief,
            plannedWorkers: command.workers ?? suggested,
            maxBudgetUsd: command.budgetUsd ?? maxBudgetUsd,
            maxTurnsPerWorker: maxTurns,
            models: swarmModels(captain, model),
          }),
        );
        if (swarm.proposalAskId !== null) workbench?.setOpenAskId(swarm.proposalAskId);
        return STARTED;
      }
    }
  };

  return async (payload: ComposerSubmitPayload): Promise<ComposerSubmitOutcome | null> => {
    const command = parseCaptainCommand(payload.prompt);
    const openAsk = workbench?.pendingAsks.find(
      (ask) => ask.id === workbench.openAskId && ask.allowFreeText,
    );
    if (command !== null) {
      if (payload.attachments.length > 0) return fail("Commands can't include attachments.");
      return run(command, payload.modelSelection);
    }
    if (openAsk === undefined || payload.prompt.trim() === "") return null;
    if (payload.attachments.length > 0) return fail("Answers can't include attachments.");
    const next = askAfter(workbench?.pendingAsks ?? [], openAsk.id);
    await mutate((api) =>
      api.resolveThreadAsk(openAsk.id, { action: "answer", freeTextAnswer: payload.prompt }),
    );
    workbench?.setOpenAskId(next);
    return STARTED;
  };
}
