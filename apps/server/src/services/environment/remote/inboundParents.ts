import type { Database } from "bun:sqlite";
import {
  type ProjectCandidate,
  ProviderKind,
  type ProviderSnapshot,
  type RemoteCaller,
} from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { pickDefaultModelSelection } from "../../agent/agentPrompts.ts";
import { insertThreadRow } from "../../threadStore.ts";

const decodeParent = Schema.decodeUnknownSync(
  Schema.Struct({
    threadId: ThreadId,
    originEnvironmentId: Schema.String,
    originThreadId: ThreadId,
    projectId: ProjectId,
    callerProviderKind: ProviderKind,
    originDepth: Schema.Number,
  }),
);

export const readInboundParent = (db: Database, threadId: string) => {
  const row = db
    .query(
      `SELECT thread_id AS threadId, origin_environment_id AS originEnvironmentId,
       origin_thread_id AS originThreadId, project_id AS projectId,
       caller_provider_kind AS callerProviderKind, origin_depth AS originDepth
     FROM inbound_parents WHERE thread_id = ?`,
    )
    .get(threadId);

  return row ? decodeParent(row) : null;
};

export const isInboundParentThread = (db: Database, threadId: string): boolean =>
  db.query("SELECT 1 FROM inbound_parents WHERE thread_id = ?").get(threadId) !== null;

export const originOf = (caller: RemoteCaller) => caller.environment?.id ?? "remote";

const parentTitle = (caller: RemoteCaller) =>
  `From ${caller.environment?.name ?? "remote"}: ${caller.title}`;

export const refreshInboundParent = (db: Database, threadId: ThreadId, caller: RemoteCaller) => {
  const now = new Date().toISOString();
  db.transaction(() => {
    // A moved lead's own thread stands in as the parent, and it keeps its title.
    db.query(
      `UPDATE threads SET title = ?, runtime_mode = ?, environment_name = ?, updated_at = ?
       WHERE id = ? AND NOT EXISTS (
         SELECT 1 FROM inbound_parents WHERE thread_id = threads.id AND handoff_id IS NOT NULL)`,
    ).run(parentTitle(caller), caller.runtimeMode, caller.environment?.name ?? null, now, threadId);
    db.query(
      `UPDATE inbound_parents SET caller_provider_kind = ?, origin_depth = ?, last_seen_at = ?
       WHERE thread_id = ?`,
    ).run(caller.providerKind, caller.depth, now, threadId);
  })();
};

export const upsertInboundParent = (
  db: Database,
  deps: { readonly snapshots: ReadonlyArray<ProviderSnapshot> },
  { caller, project }: { readonly caller: RemoteCaller; readonly project: ProjectCandidate },
) =>
  db.transaction(() => {
    const origin = originOf(caller);
    const existing = db
      .query<{ thread_id: string }, [string, string, string]>(
        `SELECT thread_id FROM inbound_parents
     WHERE origin_environment_id = ? AND origin_thread_id = ? AND project_id = ?`,
      )
      .get(origin, caller.threadId, project.id);

    if (existing) {
      const threadId = ThreadId.make(existing.thread_id);
      refreshInboundParent(db, threadId, caller);

      return threadId;
    }

    const threadId = ThreadId.make(crypto.randomUUID());
    const now = new Date().toISOString();
    const local = deps.snapshots.filter((provider) => provider.enabled);
    const preferred = local.filter(
      (provider) => provider.kind === caller.providerKind && provider.status === "ready",
    );
    const modelSelection = pickDefaultModelSelection(preferred.length ? preferred : local, {
      excludeAntigravity: caller.providerKind !== "antigravity",
    });
    insertThreadRow(db, {
      id: threadId,
      projectId: project.id,
      projectName: project.name,
      title: parentTitle(caller),
      runtime: "local",
      branch: project.defaultBranch ?? "main",
      cwd: project.path,
      modelSelection,
      runtimeMode: caller.runtimeMode,
      interactionMode: "default",
      status: { kind: "idle" },
      environment: caller.environment ?? undefined,
      spawned: true,
      now,
    });
    db.query("UPDATE threads SET remote_thread_id = ? WHERE id = ?").run(caller.threadId, threadId);

    db.query(`INSERT INTO inbound_parents
    (thread_id, origin_environment_id, origin_thread_id, project_id, caller_provider_kind, origin_depth, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      threadId,
      origin,
      caller.threadId,
      project.id,
      caller.providerKind,
      caller.depth,
      now,
    );

    return threadId;
  })();
