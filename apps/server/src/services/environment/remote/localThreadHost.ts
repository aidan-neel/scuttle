import type { Database } from "bun:sqlite";
import {
  HandoffImportedResult,
  type HandoffImportInput,
  type HandoffQueuedMessage,
  type ProviderSnapshot,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { readOriginRemote } from "../../../cloud/cloudProjectGit.ts";
import { pickDefaultModelSelection } from "../../agent/agentPrompts.ts";
import type { EventBus } from "../../EventBus.ts";
import { ProjectService } from "../../ProjectService.ts";
import { resolveProject } from "../../projectResolve.ts";
import type { ProviderService } from "../../ProviderService.ts";
import type { SessionRollovers } from "../../sessionRollover.ts";
import { publishQueue } from "../../threadQueueDispatch.ts";
import { deriveThreadInputTitle, insertThreadRow, readThreadById } from "../../threadStore.ts";
import type { ThreadTurnBoundary } from "../../threadTurnBoundary.ts";
import { localizeSelection } from "./localizeSelection.ts";
import {
  checkWorkers,
  EnvironmentMoveError,
  handoffQueue,
  isBusy,
  restoreHandoffQueue,
  type ThreadHost,
} from "./threadHost.ts";

const conflict = (detail: string) => new EnvironmentMoveError({ reason: "conflict", detail });
const missing = (id: ThreadId) =>
  new EnvironmentMoveError({ reason: "not-found", detail: `Thread "${id}" was not found.` });

const selectionFor = (input: HandoffImportInput, snapshots: ReadonlyArray<ProviderSnapshot>) => {
  const localized = localizeSelection(input.modelSelection, snapshots);
  if (localized.kind === "exact") return { selection: localized.selection, warnings: [] };
  if (localized.kind === "localized")
    return { selection: localized.selection, warnings: [localized.warning] };

  const enabled = snapshots.filter((p) => p.enabled);
  const preferred = enabled.filter(
    (p) => p.kind === input.modelSelection.providerKind && p.status === "ready" && p.models.length,
  );
  const selection = pickDefaultModelSelection(preferred.length ? preferred : enabled, {
    excludeAntigravity: input.modelSelection.providerKind !== "antigravity",
  });

  return {
    selection,
    warnings: [`${localized.message} Using ${selection.providerId} / ${selection.model}.`],
  };
};

const decodeResult = Schema.decodeUnknownSync(Schema.fromJsonString(HandoffImportedResult));

const savedImport = (db: Database, input: HandoffImportInput) => {
  const cached = db
    .query<{ result_json: string }, [string, string]>(
      `SELECT result_json FROM inbound_requests WHERE origin_environment_id = ? AND request_id = ?
      AND kind = 'handoff' AND state = 'done'`,
    )
    .get(input.source?.id ?? "remote", input.handoffId);

  return cached ? decodeResult(cached.result_json) : null;
};

const wasImported = (db: Database, id: ThreadId) =>
  db
    .query(`SELECT 1 FROM inbound_requests WHERE kind = 'handoff' AND state = 'done'
    AND json_extract(result_json, '$.thread.id') = ? LIMIT 1`)
    .get(id) !== null;

export const makeLocalThreadHost = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus["Service"];
  readonly projects: ProjectService["Service"];
  readonly providers: ProviderService["Service"];
  readonly compact: SessionRollovers["compact"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly boundary: ThreadTurnBoundary;
}): ThreadHost => {
  const { db, eventBus, boundary } = deps;

  const exportThread = Effect.fn("LocalThreadHost.exportThread")(function* (threadId: ThreadId) {
    const thread = readThreadById(db, threadId);
    if (!thread) return yield* missing(threadId);
    if (thread.environment || deps.activeRuns.has(threadId) || isBusy(thread))
      return yield* conflict("Only an idle thread on this machine can be exported.");
    yield* checkWorkers(db, threadId);

    const project = yield* deps.projects
      .get(thread.projectId)
      .pipe(
        Effect.mapError(
          (error) => new EnvironmentMoveError({ reason: "invalid", detail: error.message }),
        ),
      );
    const origin = project.isScratch ? null : yield* readOriginRemote(project.path);
    const compacted = yield* Effect.tryPromise({
      try: () => deps.compact(thread),
      catch: (error) => new EnvironmentMoveError({ reason: "unavailable", detail: String(error) }),
    });
    yield* checkWorkers(db, threadId);

    return {
      thread: compacted.thread,
      branch: compacted.thread.branch,
      summary: compacted.summary,
      queued: handoffQueue(db, threadId),
      cloudProjectId: origin?.projectId ?? null,
    };
  });

  const importThread = Effect.fn("LocalThreadHost.importThread")(function* (
    input: HandoffImportInput,
  ) {
    const cached = savedImport(db, input);
    if (cached) return cached;

    const resolved = yield* resolveProject(input.project).pipe(
      Effect.provideService(ProjectService, deps.projects),
    );
    if (resolved.kind === "unresolved")
      return yield* new EnvironmentMoveError({ reason: "invalid", detail: resolved.message });

    const { project, matchedBy } = resolved;
    const { selection, warnings } = selectionFor(input, yield* deps.providers.listSnapshots());
    const result = db.transaction(() => {
      const concurrent = savedImport(db, input);
      if (concurrent) return concurrent;

      const now = new Date().toISOString();
      const id = ThreadId.make(crypto.randomUUID());
      insertThreadRow(db, {
        id,
        projectId: project.id,
        projectName: project.name,
        title: deriveThreadInputTitle(project.name, input.title),
        runtime: "local",
        branch: input.branch ?? project.defaultBranch ?? "main",
        cwd: project.path,
        modelSelection: selection,
        runtimeMode: input.runtimeMode,
        interactionMode: input.interactionMode,
        status: { kind: "idle" },
        now,
      });
      db.query("UPDATE threads SET active_summary = ? WHERE id = ?").run(input.summary, id);
      const thread = readThreadById(db, id);
      if (!thread) throw new Error("Could not read the imported thread.");

      const imported = { thread, project, matchedBy, warnings };
      db.query(`INSERT INTO inbound_requests
        (origin_environment_id, request_id, kind, state, result_json, created_at)
        VALUES (?, ?, 'handoff', 'done', ?, ?)`).run(
        input.source?.id ?? "remote",
        input.handoffId,
        JSON.stringify(imported),
        now,
      );

      return imported;
    })();
    eventBus.publishSync({ kind: "thread.upserted", thread: result.thread });

    return result;
  });

  const completeImport = Effect.fn("LocalThreadHost.completeImport")(function* (
    id: ThreadId,
    queued: ReadonlyArray<HandoffQueuedMessage>,
  ) {
    const thread = readThreadById(db, id);
    if (!thread || !wasImported(db, id)) return yield* missing(id);
    if (thread.environment) return yield* conflict("This thread has moved to another machine.");
    if (!queued.length) return;

    db.transaction(() => restoreHandoffQueue(db, id, queued))();
    publishQueue(db, eventBus, id);
    if (!isBusy(thread)) boundary.requestDrain(id);
  });

  const abortImport = Effect.fn("LocalThreadHost.abortImport")(function* (id: ThreadId) {
    const removed = db.transaction(() => {
      if (!readThreadById(db, id)) return "absent";
      if (!wasImported(db, id)) return "invalid";

      const turns = db
        .query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM turns WHERE thread_id = ?")
        .get(id);
      if (turns?.n !== 0) return "started";

      db.query("DELETE FROM threads WHERE id = ?").run(id);
      db.query(
        "DELETE FROM inbound_requests WHERE kind = 'handoff' AND json_extract(result_json, '$.thread.id') = ?",
      ).run(id);

      return "removed";
    })();
    if (removed === "invalid") return yield* missing(id);
    if (removed === "started") return yield* conflict("The imported thread already has turns.");
    if (removed === "removed") eventBus.publishSync({ kind: "thread.deleted", threadId: id });
  });

  return {
    exportThread: (id) => boundary.runEffect(id, exportThread(id)),
    importThread,
    completeImport: (id, queued) => boundary.runEffect(id, completeImport(id, queued)),
    abortImport: (id) => boundary.runEffect(id, abortImport(id)),
  };
};
