import type { Database } from "bun:sqlite";
import * as NodePath from "node:path";
import {
  type CompactThreadInput,
  type CompactThreadResult,
  EnvironmentHandoffId,
  type MoveEnvironmentInput,
  type MoveThreadEnvironmentResult,
  type Project,
  type Thread,
} from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { expandHome } from "../../providers/catalog.ts";
import { hasActiveDelegations } from "../agent/agentWorkStore.ts";
import { readAgentByPrimaryThreadId } from "../agent/agentStore.ts";
import { truncate } from "../agent/agentText.ts";
import { MAX_SUMMARY_CHARS } from "../compactionSummary.ts";
import type * as EventBus from "../EventBus.ts";
import { publishQueue } from "../threadQueueDispatch.ts";
import { readThreadById } from "../threadStore.ts";
import type { EnvironmentDirectoryError, EnvironmentResolver } from "./EnvironmentDirectory.ts";
import { insertEnvironmentHandoff, readLastTurnId } from "./environmentHandoffStore.ts";
import { readPendingMoveRequestId } from "./pendingEnvironmentMoveStore.ts";
import { isLocalDirectory } from "./localFolder.ts";
import {
  environmentHandoffFocus,
  formatEnvironmentHandoffNote,
  planEnvironmentMove,
} from "./environmentMovePlan.ts";
import {
  checkWorkers,
  EnvironmentMoveError,
  handoffQueue,
  isBusy,
  restoreHandoffQueue,
} from "./remote/threadHost.ts";
import { exportRemote, importRemote, prepareTarget } from "./remote/outboundHandoff.ts";
import { recordImport } from "./remote/handoffRecovery.ts";
import type { RemoteEnvironmentClient } from "./remote/RemoteEnvironmentClient.ts";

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
  readonly client?: RemoteEnvironmentClient["Service"] | undefined;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly compact: (thread: Thread, input: CompactThreadInput) => Promise<CompactThreadResult>;
  readonly getProject: (id: ProjectId) => Effect.Effect<Project, { readonly message: string }>;
  readonly resolveEnvironment: EnvironmentResolver;
}

export const makeEnvironmentMover = (deps: EnvironmentMoverDeps) =>
  Effect.fn("ThreadService.moveEnvironment")(function* (
    threadId: ThreadId,
    input: MoveEnvironmentInput,
    pendingRequestId: string | null = readPendingMoveRequestId(deps.db, threadId),
  ) {
    const { db, eventBus, client } = deps;
    const thread = readThreadById(db, threadId);
    if (thread === null) {
      return yield* new EnvironmentMoveError({
        reason: "not-found",
        detail: `Thread "${threadId}" was not found.`,
      });
    }

    yield* checkWorkers(db, threadId);

    const invalid = (error: { readonly message: string }) =>
      new EnvironmentMoveError({ reason: "invalid", detail: error.message });
    const project = yield* deps.getProject(thread.projectId).pipe(Effect.mapError(invalid));
    const target = yield* deps
      .resolveEnvironment(input.targetEnvironmentId)
      .pipe(Effect.mapError(directoryMoveError));
    const plan = planEnvironmentMove({
      thread,
      project,
      target,
      requestedCwd: input.targetCwd,
      finishMove: input.finishMove,
      isRunning: deps.activeRuns.has(thread.id) || isBusy(thread),
      isLocalDirectory,
      expandLocalPath,
    });
    if (plan.kind === "rejected") {
      return yield* new EnvironmentMoveError({ reason: plan.reason, detail: plan.detail });
    }

    const exported = yield* exportRemote(client, thread, input);
    const destination =
      target && client ? yield* prepareTarget(client, target, project, input, exported) : null;
    const toCwd = destination?.project.path ?? plan.toCwd;
    const handoffId = EnvironmentHandoffId.make(crypto.randomUUID());
    const source = exported?.thread ?? thread;
    const compactHere = !plan.from || (!client && !thread.remoteThreadId);
    const compacted = compactHere
      ? yield* Effect.tryPromise({
          try: () => deps.compact(thread, { focus: environmentHandoffFocus(plan) }),
          catch: (error) =>
            new EnvironmentMoveError({
              reason: "unavailable",
              detail: `Could not write the handoff: ${error instanceof Error ? error.message : String(error)}`,
            }),
        })
      : null;

    const summary = exported?.summary ?? compacted?.summary ?? thread.activeSummary ?? "";
    const finishing = plan.to && plan.from?.id === plan.to.id;
    const note =
      finishing || (!target && !compacted)
        ? summary
        : truncate(formatEnvironmentHandoffNote({ ...plan, toCwd }, summary), MAX_SUMMARY_CHARS);

    const messages = () => [...(exported?.queued ?? []), ...handoffQueue(db, threadId)];
    const imported = destination
      ? yield* importRemote(db, destination, thread.id, {
          handoffId,
          source: plan.from,
          sourceThreadId: source.id,
          project: { kind: "id", projectId: destination.project.id },
          title: source.title,
          branch: source.branch,
          modelSelection: source.modelSelection,
          runtimeMode: source.runtimeMode,
          interactionMode: source.interactionMode,
          summary: note,
          queued: messages(),
        })
      : null;

    const now = new Date().toISOString();
    const cwd = imported?.thread.cwd ?? toCwd;
    const bound = db.transaction(() => {
      const current = readThreadById(db, thread.id);
      if (
        !current ||
        deps.activeRuns.has(thread.id) ||
        isBusy(current) ||
        hasActiveDelegations(db, threadId)
      )
        return null;

      const update = db
        .prepare(
          `UPDATE threads
         SET environment_id = ?, environment_name = ?, remote_thread_id = ?, cwd = ?, runtime = ?, active_runtime = NULL,
             active_summary = ?, pending_environment_at = NULL, pending_environment_id = NULL,
             pending_environment_name = NULL, pending_environment_request_id = NULL, updated_at = ?
         WHERE id = ? AND pending_environment_request_id IS ? AND environment_id IS ?
           AND remote_thread_id IS ? AND session_epoch = ? AND cwd = ?`,
        )
        .run(
          plan.to?.id ?? null,
          plan.to?.name ?? null,
          imported?.thread.id ?? null,
          cwd,
          plan.runtime,
          note,
          now,
          thread.id,
          pendingRequestId,
          plan.from?.id ?? null,
          thread.remoteThreadId ?? null,
          compacted?.sessionEpoch ?? thread.sessionEpoch ?? 0,
          thread.cwd,
        );
      if (!update.changes) return null;

      const queued = messages();
      if (imported) {
        recordImport(db, handoffId, imported.thread.id, queued);
        db.query("DELETE FROM queued_turns WHERE thread_id = ? AND status = 'queued'").run(
          thread.id,
        );
      } else if (exported) {
        restoreHandoffQueue(db, thread.id, exported.queued);
      }

      const handoff = insertEnvironmentHandoff(db, {
        id: handoffId,
        threadId: thread.id,
        afterTurnId: readLastTurnId(db, thread.id),
        from: plan.from,
        to: plan.to,
        fromCwd: plan.fromCwd,
        toCwd: cwd,
        summary: note,
        createdAt: now,
      });

      return { handoff, queued };
    })();

    if (!bound) {
      if (imported) yield* imported.finish(null);
      yield* checkWorkers(db, threadId);

      return yield* new EnvironmentMoveError({
        reason: "conflict",
        detail: "The thread changed while the handoff was being written. Try moving it again.",
      });
    }

    const { handoff, queued } = bound;
    const moved = readThreadById(db, thread.id)!;
    eventBus.publishSync({ kind: "thread.upserted", thread: moved });
    eventBus.publishSync({ kind: "thread.environmentHandoff", handoff });
    if (imported || exported) publishQueue(db, eventBus, threadId);
    const agent = readAgentByPrimaryThreadId(db, thread.id);
    if (agent !== null) eventBus.publishSync({ kind: "agent.upserted", agent });

    if (imported) yield* imported.finish(queued);

    return { thread: moved, handoff } satisfies MoveThreadEnvironmentResult;
  });
