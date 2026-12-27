import type { Database } from "bun:sqlite";
import { type EnvironmentBinding, type HandoffReleaseInput } from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { bindingVersion } from "../../../cloud/cloudFleetMaterialize.ts";
import { insertEnvironmentHandoff, readLastTurnId } from "../environmentHandoffStore.ts";
import { readThreadById } from "../../threadStore.ts";
import { readCrew } from "./crewHandover.ts";
import { forgetHandoff, listHandoffsOf, saveHandoffStep } from "./leadHandoffStore.ts";
import { resumeDuties } from "./leadDuties.ts";
import { readLeadIdentity, type LeadIdentity } from "./leadIdentity.ts";
import { relabelHandoffs, withThreadId } from "./leadRecord.ts";
import { returnLead } from "./leadTransfer.ts";
import {
  changedDuringMove,
  type MoveContext,
  type MoveJob,
  requireLeadHandoff,
  writeNote,
  writeSummary,
} from "./moveJob.ts";
import { remoteMoveError, remoteThreadHost } from "./remoteThreadHost.ts";
import { saveImport } from "./stagedImports.ts";
import { EnvironmentMoveError, unshelveQueue } from "./threadHost.ts";

const lastSeq = (db: Database, threadId: ThreadId) =>
  db
    .query<{ seq: number | null }, [string]>(
      "SELECT MAX(seq) AS seq FROM turns WHERE thread_id = ?",
    )
    .get(threadId)?.seq ?? -1;

const pointerOf = ({ thread }: MoveJob) =>
  thread.environment && thread.remoteThreadId
    ? { source: thread.environment, remoteThreadId: thread.remoteThreadId }
    : null;

/**
 * Brings a lead back from another machine with its latest work. This machine saves a copy it
 * doesn't start, the source lets go in one transaction, and only then does the lead start here.
 */
export const bringBack = Effect.fn("BringLeadBack.bringBack")(function* (
  context: MoveContext,
  job: MoveJob,
) {
  const { db, client, handoffs, host } = context;
  const { thread, project, plan, handoffId } = job;
  const pointer = pointerOf(job);
  if (!pointer) return yield* changedDuringMove();
  const { source, remoteThreadId } = pointer;

  yield* requireLeadHandoff(client, source).pipe(
    Effect.mapError((error) => describeOffline(error, source)),
  );
  const identity = readLeadIdentity(db, yield* client.self());
  const exported = yield* remoteThreadHost(client, source.id)
    .exportThread(remoteThreadId, { handoffId, to: identity.binding })
    .pipe(Effect.mapError((error) => describeOffline(remoteMoveError(error), source)));

  const relabeled = relabelHandoffs(exported.record, source, identity.binding.id);
  const own = withThreadId(relabeled, thread, lastSeq(db, thread.id));
  const version = Math.max(own.thread.bindingVersion, bindingVersion(db, "threads", thread.id) + 1);
  const record = {
    ...own,
    thread: { ...own.thread, bindingVersion: version },
    agent: own.agent && { ...own.agent, bindingVersion: version },
  };
  const { workers, sessionEpoch, lastTurnId } = exported;
  const summary = writeNote({ ...plan, from: source }, exported.summary, workers, 0);
  const place = {
    cwd: plan.toCwd,
    runtime: plan.runtime,
    worktreePath: plan.runtime === "worktree" ? plan.toCwd : null,
  };
  const { staged, warnings } = yield* host.stage(
    {
      handoffId,
      source,
      project: { kind: "id", projectId: project.id },
      record,
      summary,
      fromCwd: exported.record.thread.cwd ?? thread.cwd,
      crew: { environment: source, workers },
    },
    project,
    place,
  );

  const releasing = db.transaction(() => {
    const candidate = {
      id: project.id,
      name: project.name,
      path: project.path,
      isScratch: project.isScratch,
    };
    saveImport(db, staged, {
      threadId: thread.id,
      cwd: place.cwd,
      project: { ...candidate, cloudProjectId: null },
      matchedBy: "id",
      warnings,
    });

    return saveHandoffStep(db, handoffId, thread.id, source, {
      phase: "releasing",
      remoteThreadId,
      release: releaseInput(job, identity, { summary, version, sessionEpoch, lastTurnId }),
    });
  })();
  const outcome = yield* handoffs.settle(releasing);
  if (outcome.kind === "refused")
    return yield* new EnvironmentMoveError({ reason: "conflict", detail: outcome.detail });
  if (outcome.kind === "waiting") {
    return yield* new EnvironmentMoveError({
      reason: "conflict",
      detail: `${source.name} stopped answering during the move. Scuttle finishes it once ${source.name} is back.`,
    });
  }
});

const describeOffline = (error: EnvironmentMoveError, source: EnvironmentBinding) =>
  error.reason === "unavailable"
    ? new EnvironmentMoveError({
        reason: "unavailable",
        detail: `${source.name} isn't answering. Try again when it's back, or continue without its latest work.`,
      })
    : error;

const releaseInput = (
  { thread, plan, handoffId }: MoveJob,
  identity: LeadIdentity,
  state: {
    readonly summary: string;
    readonly version: number;
    readonly sessionEpoch: number | null;
    readonly lastTurnId: TurnId | null;
  },
): HandoffReleaseInput => ({
  handoffId,
  to: identity.binding,
  origin: identity.origin,
  toThreadId: thread.id,
  toCwd: plan.toCwd,
  summary: state.summary,
  bindingVersion: state.version,
  sessionEpoch: state.sessionEpoch,
  lastTurnId: state.lastTurnId,
});

/**
 * Continues here from the saved summary, without the other machine. That machine lets go when it
 * is next reachable, and the workers it has then report here.
 */
export const takeBack = Effect.fn("BringLeadBack.takeBack")(function* (
  context: MoveContext,
  job: MoveJob,
) {
  const { db, client, eventBus, host } = context;
  const { thread, plan, handoffId } = job;
  const pointer = pointerOf(job);
  const identity = readLeadIdentity(db, yield* client.self());

  // Without a copy on the other machine, the whole conversation is still here.
  const written = pointer
    ? (thread.activeSummary ?? "")
    : (yield* writeSummary(context, job)).summary;

  const crew = db.transaction(() => {
    const current = readThreadById(db, thread.id);
    if (current?.environment?.id !== thread.environment?.id) return null;
    if (current?.remoteThreadId !== thread.remoteThreadId) return null;

    // The other machine may never have started its copy. Its messages belong here again.
    for (const { handoffId: earlier, step } of listHandoffsOf(db, thread.id)) {
      if (step.phase === "completing") unshelveQueue(db, thread.id);
      if (step.phase === "completing" && pointer) {
        saveHandoffStep(db, earlier, thread.id, pointer.source, { phase: "staging" });
      } else {
        forgetHandoff(db, earlier);
      }
    }

    const summary = writeNote(plan, written, readCrew(db, thread.id), 0);
    const home = returnLead(db, {
      threadId: thread.id,
      cwd: plan.toCwd,
      runtime: plan.runtime,
      summary,
    });
    const handoff = insertEnvironmentHandoff(db, {
      id: handoffId,
      threadId: thread.id,
      afterTurnId: readLastTurnId(db, thread.id),
      from: plan.from,
      to: null,
      fromCwd: plan.fromCwd,
      toCwd: plan.toCwd,
      summary,
      createdAt: new Date().toISOString(),
    });
    if (pointer) {
      const version = bindingVersion(db, "threads", thread.id);
      saveHandoffStep(db, handoffId, thread.id, pointer.source, {
        phase: "superseding",
        resumed: resumeDuties(db, thread.id, pointer.source),
        remoteThreadId: pointer.remoteThreadId,
        release: releaseInput(job, identity, {
          summary,
          version,
          sessionEpoch: null,
          lastTurnId: null,
        }),
      });
    }

    return { home, handoff };
  })();
  if (!crew) return yield* changedDuringMove();

  host.publishLead(thread.id);
  eventBus.publishSync({ kind: "thread.environmentHandoff", handoff: crew.handoff });
  context.welcomeCrew(thread.id, crew.home);
});
