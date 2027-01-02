import { beforeMove } from "../agentMessageSteer.ts";
import type { Database } from "bun:sqlite";
import * as NodePath from "node:path";
import {
  type EnvironmentBinding,
  EnvironmentHandoffId,
  type MoveEnvironmentInput,
  type MoveThreadEnvironmentResult,
  type Project,
  type Thread,
} from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { expandHome } from "../../providers/catalog.ts";
import { readAgentByPrimaryThreadId } from "../agent/agentStore.ts";
import { readThreadById } from "../threadStore.ts";
import type { EnvironmentDirectoryError, EnvironmentResolver } from "./EnvironmentDirectory.ts";
import { planEnvironmentMove, type PlannedMove } from "./environmentMovePlan.ts";
import { listEnvironmentHandoffs } from "./environmentHandoffStore.ts";
import { isLocalDirectory } from "./localFolder.ts";
import { readPendingMoveRequestId } from "./pendingEnvironmentMoveStore.ts";
import { listHandoffsOf } from "./remote/leadHandoffStore.ts";
import { bringBack, takeBack } from "./remote/bringLeadBack.ts";
import type { MoveContext, MoveJob } from "./remote/moveJob.ts";
import { prepareTarget, sendLead } from "./remote/sendLead.ts";
import { EnvironmentMoveError, isBusy } from "./remote/threadHost.ts";

export { EnvironmentMoveError, isBusy };

/** Keeps "couldn't reach the directory" apart from "that machine isn't linked". */
export const directoryMoveError = (error: EnvironmentDirectoryError) =>
  new EnvironmentMoveError({
    reason: error.reason === "unavailable" ? "unavailable" : "invalid",
    detail: error.message,
  });

export const expandLocalPath = (path: string): string => NodePath.resolve(expandHome(path));

export interface EnvironmentMoverDeps {
  readonly db: Database;
  readonly context: MoveContext;
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly getProject: (id: ProjectId) => Effect.Effect<Project, { readonly message: string }>;
  readonly resolveEnvironment: EnvironmentResolver;
}

/** An orchestrator works across every machine from its own, so it never moves. */
export const checkMovable = (db: Database, threadId: ThreadId) => {
  const agent = readAgentByPrimaryThreadId(db, threadId);
  return agent?.kind === "orchestrator"
    ? Effect.fail(
        new EnvironmentMoveError({
          reason: "invalid",
          detail: `${agent.name} stays on this machine and orchestrates across all linked environments.`,
        }),
      )
    : Effect.void;
};

const invalid = (error: { readonly message: string }) =>
  new EnvironmentMoveError({ reason: "invalid", detail: error.message });

export const makeEnvironmentMover = (deps: EnvironmentMoverDeps) => {
  const { db } = deps;

  const readThread = (threadId: ThreadId) =>
    Effect.suspend(() => {
      const thread = readThreadById(db, threadId);
      return thread
        ? Effect.succeed(thread)
        : Effect.fail(
            new EnvironmentMoveError({
              reason: "not-found",
              detail: `Thread "${threadId}" was not found.`,
            }),
          );
    });

  /** Finishes an earlier move first, so the thread never has two in flight. */
  const settleEarlier = Effect.fn("EnvironmentMover.settleEarlier")(function* (
    threadId: ThreadId,
    input: MoveEnvironmentInput,
  ) {
    for (const handoff of listHandoffsOf(db, threadId)) {
      if (handoff.step.phase === "staging") continue;
      if (input.discardRemoteWork && handoff.step.phase === "completing") continue;

      const outcome = yield* deps.context.handoffs.settle(handoff);
      const blocks =
        handoff.step.phase === "releasing" || handoff.environmentId === input.targetEnvironmentId;
      if (outcome.kind === "waiting" && blocks) {
        return yield* new EnvironmentMoveError({
          reason: "unavailable",
          detail: `The last move still has to finish on ${handoff.environmentName}, which isn't answering.`,
        });
      }
    }
  });

  const planMove = Effect.fn("EnvironmentMover.plan")(function* (
    thread: Thread,
    target: EnvironmentBinding | null,
    input: MoveEnvironmentInput,
  ) {
    const project = yield* deps.getProject(thread.projectId).pipe(Effect.mapError(invalid));
    const plan = planEnvironmentMove({
      thread,
      project,
      target,
      requestedCwd: input.targetCwd,
      finishMove: input.finishMove,
      isRunning: deps.activeRuns.has(thread.id) || isBusy(thread) || !!beforeMove(db, thread.id),
      isLocalDirectory,
      expandLocalPath,
    });
    if (plan.kind === "rejected") {
      return yield* new EnvironmentMoveError({ reason: plan.reason, detail: plan.detail });
    }

    return { project, plan };
  });

  return Effect.fn("ThreadService.moveEnvironment")(function* (
    threadId: ThreadId,
    input: MoveEnvironmentInput,
    pendingRequestId: string | null = readPendingMoveRequestId(db, threadId),
  ) {
    yield* readThread(threadId);
    yield* checkMovable(db, threadId);
    yield* settleEarlier(threadId, input);

    const thread = yield* readThread(threadId);
    const target = yield* deps
      .resolveEnvironment(input.targetEnvironmentId)
      .pipe(Effect.mapError(directoryMoveError));
    const { project, plan } = yield* planMove(thread, target, input);
    const newJob = (current: Thread, planned: PlannedMove): MoveJob => ({
      thread: current,
      project,
      plan: planned,
      input,
      handoffId: EnvironmentHandoffId.make(crypto.randomUUID()),
      pendingRequestId,
    });

    const { context } = deps;
    const destination = target ? yield* prepareTarget(context, target, project, input) : null;
    const returning = thread.environment !== undefined && thread.remoteThreadId !== undefined;
    if (returning) {
      // A move between two other machines passes through here, so only two machines are ever
      // involved at once.
      const here = target ? { ...plan, to: null, toCwd: project.path } : plan;
      const job = newJob(thread, here);
      yield* input.discardRemoteWork ? takeBack(context, job) : bringBack(context, job);
    } else if (!target) {
      yield* takeBack(context, newJob(thread, plan));
    }

    if (destination) {
      const current = yield* readThread(threadId);
      const onward = returning ? { ...plan, from: null, fromCwd: current.cwd } : plan;
      const pending = returning ? readPendingMoveRequestId(db, threadId) : pendingRequestId;
      yield* sendLead(
        context,
        { ...newJob(current, onward), pendingRequestId: pending },
        destination,
      );
    }

    const handoff = listEnvironmentHandoffs(db, threadId).at(-1);
    if (!handoff) {
      return yield* new EnvironmentMoveError({
        reason: "conflict",
        detail: "The move didn't finish. Try again.",
      });
    }

    return { thread: yield* readThread(threadId), handoff } satisfies MoveThreadEnvironmentResult;
  });
};
