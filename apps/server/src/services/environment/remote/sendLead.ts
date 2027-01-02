import { beforeMove } from "../../agentMessageSteer.ts";
import type {
  EnvironmentBinding,
  MoveEnvironmentInput,
  Project,
  ProjectTarget,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readOriginRemote } from "../../../cloud/cloudProjectGit.ts";
import { hasStartingRun } from "../../schedule/runLifecycle.ts";
import { publishQueue } from "../../threadQueueDispatch.ts";
import { readThreadById } from "../../threadStore.ts";
import { readPendingMoveRequestId } from "../pendingEnvironmentMoveStore.ts";
import { readCrew } from "./crewHandover.ts";
import { readLeadIdentity } from "./leadIdentity.ts";
import { forgetHandoff, saveHandoffStep } from "./leadHandoffStore.ts";
import { buildLeadRecord, relabelHandoffs } from "./leadRecord.ts";
import { departLead } from "./leadTransfer.ts";
import {
  changedDuringMove,
  type MoveContext,
  type MoveJob,
  requireLeadHandoff,
  writeNote,
  writeSummary,
} from "./moveJob.ts";
import { remoteMoveError, remoteThreadHost } from "./remoteThreadHost.ts";
import { EnvironmentMoveError, handoffQueue, isBusy } from "./threadHost.ts";

const projectTarget = Effect.fn("SendLead.projectTarget")(function* (
  project: Project,
  input: MoveEnvironmentInput,
): Effect.fn.Return<ProjectTarget> {
  if (input.targetProjectId) return { kind: "id", projectId: input.targetProjectId };
  if (input.targetCwd) return { kind: "cwd", cwd: input.targetCwd, create: true };
  if (project.isScratch) return { kind: "scratch" };

  const origin = project.environment ? null : yield* readOriginRemote(project.path);
  return { kind: "git-remote", cloudProjectId: origin?.projectId ?? null };
});

/** Checks that the target can take the lead, before the source writes anything. */
export const prepareTarget = Effect.fn("SendLead.prepareTarget")(function* (
  { client }: Pick<MoveContext, "client">,
  environment: EnvironmentBinding,
  project: Project,
  input: MoveEnvironmentInput,
) {
  yield* requireLeadHandoff(client, environment);
  const selector = yield* projectTarget(project, input);
  const resolved = yield* client
    .resolveProject(environment.id, selector)
    .pipe(Effect.mapError(remoteMoveError));
  if (resolved.kind === "unresolved")
    return yield* new EnvironmentMoveError({ reason: "invalid", detail: resolved.message });

  return {
    environment,
    project: resolved.project,
    cloudProjectId: selector.kind === "git-remote" ? selector.cloudProjectId : null,
  };
});

export type Destination = Effect.Success<ReturnType<typeof prepareTarget>>;

/**
 * Moves a lead from this machine to another. The target saves a copy it doesn't start, this
 * machine lets go in one transaction, and only then does the target start it.
 */
export const sendLead = Effect.fn("SendLead.send")(function* (
  context: MoveContext,
  job: MoveJob,
  destination: Destination,
) {
  const { db, client, handoffs, eventBus } = context;
  const { handoffId, plan } = job;
  const { environment, project } = destination;
  const threadId = job.thread.id;
  const target = remoteThreadHost(client, environment.id);

  // An older version bound this thread without sending it. Its summary is already written.
  const written = plan.from
    ? { thread: job.thread, summary: job.thread.activeSummary ?? "" }
    : yield* writeSummary(context, job);
  const { thread } = written;
  const identity = readLeadIdentity(db, yield* client.self());
  const built = buildLeadRecord(db, thread, destination.cloudProjectId);
  if (!built) {
    return yield* new EnvironmentMoveError({
      reason: "invalid",
      detail: `This conversation has a field ${environment.name} can't store.`,
    });
  }
  const record = relabelHandoffs(built, identity.binding, environment.id);
  const workers = readCrew(db, threadId);
  const noteFor = (toCwd: string) =>
    writeNote({ ...plan, toCwd }, written.summary, workers, handoffQueue(db, threadId).length);

  const staged = saveHandoffStep(db, handoffId, threadId, environment, { phase: "staging" });
  const imported = yield* target
    .importThread({
      handoffId,
      source: identity.binding,
      project: { kind: "id", projectId: project.id },
      record,
      summary: noteFor(project.path),
      fromCwd: thread.cwd,
      crew: { environment: identity.binding, workers },
    })
    .pipe(Effect.result);
  if (imported._tag === "Failure") {
    yield* handoffs.settle(staged);
    return yield* remoteMoveError(imported.failure);
  }

  const { cwd } = imported.success;
  const summary = noteFor(cwd);
  const departed = db.transaction(() => {
    const current = readThreadById(db, threadId);
    const unchanged =
      current !== null &&
      !context.activeRuns.has(threadId) &&
      !isBusy(current) &&
      !hasStartingRun(db, threadId) &&
      !beforeMove(db, threadId) &&
      current.environment?.id === plan.from?.id &&
      current.remoteThreadId === undefined &&
      current.sessionEpoch === thread.sessionEpoch &&
      current.cwd === thread.cwd &&
      readPendingMoveRequestId(db, threadId) === job.pendingRequestId;
    if (!unchanged) return null;

    const { handoff, queued, duties } = departLead(db, {
      thread: current,
      handoffId,
      to: environment,
      toThreadId: ThreadId.make(record.thread.id),
      toCwd: cwd,
      summary,
      bindingVersion: record.thread.bindingVersion,
      origin: environment.id,
      link: environment.id,
    });
    const completing = saveHandoffStep(db, handoffId, threadId, environment, {
      phase: "completing",
      queued,
      duties,
      cwd: current.cwd,
      runtime: current.runtime,
      summary: written.summary,
    });

    return { handoff, completing };
  })();
  if (!departed) {
    yield* handoffs.settle(staged);
    return yield* changedDuringMove();
  }

  context.host.publishLead(threadId);
  eventBus.publishSync({ kind: "thread.environmentHandoff", handoff: departed.handoff });
  publishQueue(db, eventBus, threadId);

  const outcome = yield* handoffs.settle(departed.completing);
  if (outcome.kind === "refused") {
    forgetHandoff(db, handoffId);
    return yield* new EnvironmentMoveError({ reason: "conflict", detail: outcome.detail });
  }
});
