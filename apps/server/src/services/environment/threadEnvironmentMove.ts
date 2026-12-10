import type { Database } from "bun:sqlite";
import * as NodePath from "node:path";
import type {
  CompactThreadInput,
  CompactThreadResult,
  MoveEnvironmentInput,
  MoveThreadEnvironmentResult,
  Project,
  Thread,
} from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expandHome } from "../../providers/catalog.ts";
import { readAgentByPrimaryThreadId } from "../agent/agentStore.ts";
import { truncate } from "../agent/agentText.ts";
import { MAX_SUMMARY_CHARS } from "../compactionSummary.ts";
import type * as EventBus from "../EventBus.ts";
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

export class EnvironmentMoveError extends Schema.TaggedError<EnvironmentMoveError>()(
  "EnvironmentMoveError",
  {
    reason: Schema.Literals(["not-found", "conflict", "invalid", "unavailable"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

/** Keeps "couldn't reach the directory" apart from "that machine isn't linked". */
export const directoryMoveError = (error: EnvironmentDirectoryError) =>
  new EnvironmentMoveError({
    reason: error.reason === "unavailable" ? "unavailable" : "invalid",
    detail: error.message,
  });

export const expandLocalPath = (path: string): string => NodePath.resolve(expandHome(path));

export const isBusy = (thread: Thread): boolean =>
  thread.status.kind === "running" || thread.status.kind === "needs-input";

export interface EnvironmentMoverDeps {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly compact: (thread: Thread, input: CompactThreadInput) => Promise<CompactThreadResult>;
  readonly getProject: (id: ProjectId) => Effect.Effect<Project, { readonly message: string }>;
  readonly resolveEnvironment: EnvironmentResolver;
}

/**
 * Moves a thread to another machine: writes a handoff of the conversation through the session
 * rollover, binds the thread to the target, records the move for its transcript, and drops any
 * move that was waiting for a turn to end. The caller drains the queue afterwards.
 * `pendingRequestId` is the waiting move the caller saw; the move stops if it changed meanwhile.
 */
export const makeEnvironmentMover = (deps: EnvironmentMoverDeps) =>
  Effect.fn("ThreadService.moveEnvironment")(function* (
    threadId: ThreadId,
    input: MoveEnvironmentInput,
    pendingRequestId: string | null = readPendingMoveRequestId(deps.db, threadId),
  ) {
    const { db, eventBus } = deps;
    const thread = readThreadById(db, threadId);
    if (thread === null) {
      return yield* new EnvironmentMoveError({
        reason: "not-found",
        detail: `Thread "${threadId}" was not found.`,
      });
    }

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
      isRunning: deps.activeRuns.has(thread.id) || isBusy(thread),
      isLocalDirectory,
      expandLocalPath,
    });
    if (plan.kind === "rejected") {
      return yield* new EnvironmentMoveError({ reason: plan.reason, detail: plan.detail });
    }

    const compacted = yield* Effect.tryPromise({
      try: () => deps.compact(thread, { focus: environmentHandoffFocus(plan) }),
      catch: (error) =>
        new EnvironmentMoveError({
          reason: "unavailable",
          detail: `Could not write the handoff: ${error instanceof Error ? error.message : String(error)}`,
        }),
    });

    const note = truncate(formatEnvironmentHandoffNote(plan, compacted.summary), MAX_SUMMARY_CHARS);
    const now = new Date().toISOString();
    const current = readThreadById(db, thread.id);
    if (current === null || deps.activeRuns.has(thread.id) || isBusy(current)) {
      return yield* new EnvironmentMoveError({
        reason: "conflict",
        detail: "A turn started while the handoff was being written. Stop it, then move again.",
      });
    }
    const handoff = db.transaction(() => {
      const bound = db
        .prepare(
          `UPDATE threads
           SET environment_id = ?, environment_name = ?, cwd = ?, runtime = ?, active_runtime = NULL,
               active_summary = ?, pending_environment_at = NULL, pending_environment_id = NULL,
               pending_environment_name = NULL, pending_environment_request_id = NULL, updated_at = ?
           WHERE id = ? AND pending_environment_request_id IS ?`,
        )
        .run(
          plan.to?.id ?? null,
          plan.to?.name ?? null,
          plan.toCwd,
          plan.runtime,
          note,
          now,
          thread.id,
          pendingRequestId,
        );
      if (bound.changes === 0) return null;

      return insertEnvironmentHandoff(db, {
        threadId: thread.id,
        afterTurnId: readLastTurnId(db, thread.id),
        from: plan.from,
        to: plan.to,
        fromCwd: plan.fromCwd,
        toCwd: plan.toCwd,
        summary: note,
        createdAt: now,
      });
    })();
    if (handoff === null) {
      return yield* new EnvironmentMoveError({
        reason: "conflict",
        detail: "The machine for this thread changed while the handoff was being written.",
      });
    }

    const moved = readThreadById(db, thread.id) ?? compacted.thread;
    eventBus.publishSync({ kind: "thread.upserted", thread: moved });
    eventBus.publishSync({ kind: "thread.environmentHandoff", handoff });
    const agent = readAgentByPrimaryThreadId(db, thread.id);
    if (agent !== null) eventBus.publishSync({ kind: "agent.upserted", agent });

    return { thread: moved, handoff } satisfies MoveThreadEnvironmentResult;
  });
