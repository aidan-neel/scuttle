import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import { AgentDelegationId, ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { makeAntigravityGuard } from "../../../mcp/antigravityGuard.ts";
import { wantsSeats } from "../../../mcp/delegateTaskArgs.ts";
import { executeMcpTool, type ScuttleMcpDeps } from "../../../mcp/ScuttleMcpServer.ts";
import type { McpSessionContext } from "../../../mcp/McpSessionRegistry.ts";
import { buildScuttleMcpDeps } from "../../../mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../../persistence/Sqlite.ts";
import { asString, errorMessage } from "../../../providers/guards.ts";
import { AgentService } from "../../AgentService.ts";
import {
  listQuestionsByDelegationId,
  readDelegationByDelegationId,
} from "../../agent/agentWorkStore.ts";
import { resolveProject } from "../../projectResolve.ts";
import { ProviderService } from "../../ProviderService.ts";
import { readThreadById } from "../../threadStore.ts";
import { type ApprovalRow, rowToApproval } from "../../turnQueries.ts";
import {
  originOf,
  readInboundParent,
  refreshInboundParent,
  upsertInboundParent,
} from "./inboundParents.ts";
import { remoteSession } from "./remoteSession.ts";

export class InboundError extends Schema.TaggedError<InboundError>()("InboundError", {
  status: Schema.Number,
  message: Schema.String,
}) {}

const invalid = (message: string) => new InboundError({ status: 400, message });
const decodeResult = Schema.decodeUnknownSync(Schema.fromJsonString(C.InboundDelegationResult));
const isRemoteTool = Schema.is(C.RemoteToolName);

const trySnapshot = (db: Database, id: string): C.RemoteWorkerSnapshot | null => {
  const delegation = readDelegationByDelegationId(db, id);
  if (!delegation) return null;

  const thread = readThreadById(db, delegation.childThreadId);
  if (!thread) return null;

  const approvals = db
    .query<ApprovalRow, [string]>(
      "SELECT * FROM approvals WHERE thread_id = ? AND status = 'pending' ORDER BY created_at",
    )
    .all(thread.id)
    .map(rowToApproval);

  return { delegation, thread, questions: listQuestionsByDelegationId(db, id), approvals };
};

const snapshot = (db: Database, id: string): C.RemoteWorkerSnapshot => {
  const found = trySnapshot(db, id);
  if (!found) throw new Error(`Inbound delegation "${id}" was not found.`);

  return found;
};

const resolveTarget = Effect.fn("InboundDelegations.resolveTarget")(function* (
  target: C.ProjectTarget,
) {
  const resolved = yield* resolveProject(target);
  if (resolved.kind === "unresolved") return yield* invalid(resolved.message);

  return resolved;
});

const sessionForProject = Effect.fn("InboundDelegations.sessionForProject")(function* (
  db: Database,
  caller: C.RemoteCaller,
  project: C.ProjectCandidate,
) {
  const snapshots = yield* (yield* ProviderService).listSnapshots();
  const parent = upsertInboundParent(db, { snapshots }, { caller, project });

  return remoteSession(parent, project.id);
});

const delegate = async (
  deps: ScuttleMcpDeps,
  session: McpSessionContext,
  task: C.InboundDelegationTask,
) => {
  if (wantsSeats(task)) {
    const result = await deps.delegateSeats(session, task);
    return {
      delegations: result.delegations,
      warnings: [
        ...(result.warnings ?? []),
        ...result.delegations.flatMap((seat) => seat.warnings ?? []),
      ],
      failures: result.failures ?? [],
    };
  }

  const result = await deps.delegateTask(session, task);
  return { delegations: [result], warnings: result.warnings ?? [], failures: [] };
};

const launch = Effect.fn("InboundDelegations.launch")(function* (
  db: Database,
  input: C.InboundDelegationInput,
) {
  const { project, matchedBy } = yield* resolveTarget(input.project);
  const deps = yield* buildScuttleMcpDeps;
  const session = yield* sessionForProject(db, input.caller, project);
  const { delegations, warnings, failures } = yield* Effect.tryPromise({
    try: () => delegate(deps, session, input.task),
    catch: (error) => invalid(errorMessage(error)),
  });

  const origin = originOf(input.caller);
  return db.transaction(() => {
    const workers = delegations.map(({ delegationId }, index) => {
      db.query(`INSERT INTO inbound_delegations
        (delegation_id, origin_environment_id, request_id, seat_index) VALUES (?, ?, ?, ?)`).run(
        delegationId,
        origin,
        input.requestId,
        index,
      );
      return snapshot(db, delegationId);
    });
    const result: C.InboundDelegationResult = { project, matchedBy, workers, warnings, failures };
    db.query(`UPDATE inbound_requests SET state = 'done', result_json = ?
      WHERE origin_environment_id = ? AND request_id = ?`).run(
      JSON.stringify(result),
      origin,
      input.requestId,
    );

    return result;
  })();
});

export const startInboundDelegation = Effect.fn("InboundDelegations.start")(function* (
  input: C.InboundDelegationInput,
) {
  const { db } = yield* SqliteDatabase;
  const origin = originOf(input.caller);
  const claim = db
    .query(`INSERT INTO inbound_requests
    (origin_environment_id, request_id, kind, state, created_at) VALUES (?, ?, 'delegate', 'running', ?)
    ON CONFLICT(origin_environment_id, request_id) DO UPDATE SET state = 'running'
    WHERE kind = 'delegate' AND state = 'failed'`)
    .run(origin, input.requestId, new Date().toISOString());

  if (!claim.changes) {
    const cached = db
      .query<{ result_json: string }, [string, string]>(
        `SELECT result_json FROM inbound_requests WHERE origin_environment_id = ? AND request_id = ?
       AND kind = 'delegate' AND state = 'done' AND result_json IS NOT NULL`,
      )
      .get(origin, input.requestId);
    if (cached) return decodeResult(cached.result_json);

    return yield* new InboundError({ status: 409, message: "Request is already in progress" });
  }

  return yield* launch(db, input).pipe(
    Effect.tapError(() =>
      Effect.sync(() => {
        db.query(`UPDATE inbound_requests SET state = 'failed'
        WHERE origin_environment_id = ? AND request_id = ?`).run(origin, input.requestId);
      }),
    ),
    Effect.uninterruptible,
  );
});

export const listInboundDelegations = Effect.fn("InboundDelegations.list")(function* (
  query: { readonly origin?: string; readonly requestId?: string } = {},
) {
  const { db } = yield* SqliteDatabase;
  if (
    query.origin &&
    query.requestId &&
    db
      .query(
        "SELECT 1 FROM inbound_requests WHERE origin_environment_id = ? AND request_id = ? AND state = 'running'",
      )
      .get(query.origin, query.requestId)
  ) {
    return yield* new InboundError({ status: 409, message: "Request is still starting." });
  }

  const rows = db
    .query<{ delegation_id: string }, [string | null, string | null]>(
      `SELECT delegation_id FROM inbound_delegations
     WHERE (?1 IS NULL OR origin_environment_id = ?1) AND (?2 IS NULL OR request_id = ?2)
     ORDER BY origin_environment_id, request_id, seat_index`,
    )
    .all(query.origin ?? null, query.requestId ?? null);

  return rows.flatMap((row) => {
    const found = trySnapshot(db, row.delegation_id);
    return found ? [found] : [];
  });
});

export const cancelInboundDelegation = Effect.fn("InboundDelegations.cancel")(function* (
  delegationId: AgentDelegationId,
  reason?: string,
) {
  const { db } = yield* SqliteDatabase;
  const found = db
    .query("SELECT 1 FROM inbound_delegations WHERE delegation_id = ?")
    .get(delegationId);
  if (!found)
    return yield* new InboundError({
      status: 404,
      message: `Inbound delegation "${delegationId}" was not found.`,
    });

  yield* (yield* AgentService).cancelDelegationById(delegationId, reason);

  return snapshot(db, delegationId);
});

const sessionForTask = (db: Database, input: C.OrchestrateInput) => {
  const id = asString(input.args.delegationId);
  const child = asString(input.args.childThreadId);
  if (!id && !child) return null;

  const row = db
    .query<{ parent_thread_id: string }, [string, string | null, string | null]>(
      `SELECT d.parent_thread_id FROM inbound_delegations i JOIN agent_delegations d ON d.id = i.delegation_id
     WHERE i.origin_environment_id = ?1 AND (?2 IS NULL OR d.id = ?2)
       AND (?3 IS NULL OR d.child_thread_id = ?3)`,
    )
    .get(originOf(input.caller), id ?? null, child ?? null);

  const parent = row && readInboundParent(db, row.parent_thread_id);
  if (!parent || parent.originThreadId !== input.caller.threadId) return null;

  if (parent.callerProviderKind !== input.caller.providerKind) {
    refreshInboundParent(db, parent.threadId, input.caller);
  }

  return remoteSession(parent.threadId, parent.projectId);
};

const toolSession = Effect.fn("InboundDelegations.toolSession")(function* (
  db: Database,
  input: C.OrchestrateInput,
) {
  if (input.tool.startsWith("scuttle_task_")) {
    const session = sessionForTask(db, input);
    if (!session) return yield* invalid("No inbound delegation belongs to this caller.");

    return session;
  }

  const threadId = asString(input.args.threadId);
  const projectId = threadId
    ? readThreadById(db, threadId)?.projectId
    : asString(input.args.projectId);
  const target =
    input.project ??
    (projectId
      ? ({ kind: "id", projectId: ProjectId.make(projectId) } as const)
      : ({ kind: "scratch" } as const));
  const { project } = yield* resolveTarget(target);

  return yield* sessionForProject(db, input.caller, project);
});

const executeRemoteTool = (
  db: Database,
  deps: ScuttleMcpDeps,
  input: C.OrchestrateInput,
  session: McpSessionContext,
) => {
  const { tool, args } = input;
  if (args.environmentId != null)
    throw new Error("A remote tool cannot forward to another environment.");
  const guard = makeAntigravityGuard(db, session);
  if (tool === "scuttle_thread_launch") {
    const selection =
      args.modelSelection === undefined
        ? readThreadById(db, session.threadId)?.modelSelection
        : Schema.decodeUnknownSync(C.ModelSelection)(args.modelSelection);
    if (selection) guard.assertSelection(selection, "launching a thread");
  }
  if (
    (tool === "scuttle_thread_send" || tool === "scuttle_thread_interrupt") &&
    typeof args.threadId === "string"
  )
    guard.assertThread(args.threadId, "controlling a thread");

  return executeMcpTool(tool, args, session, deps);
};

export const orchestrateRemoteTool = Effect.fn("InboundDelegations.orchestrate")(function* (
  input: C.OrchestrateInput,
) {
  if (!isRemoteTool(input.tool)) return yield* invalid("Tool is not available remotely.");

  const { db } = yield* SqliteDatabase;
  const deps = yield* buildScuttleMcpDeps;
  return yield* toolSession(db, input).pipe(
    Effect.flatMap((session) =>
      Effect.tryPromise({
        try: () => executeRemoteTool(db, deps, input, session),
        catch: (error) => invalid(errorMessage(error)),
      }),
    ),
    Effect.match({
      onFailure: (error): C.OrchestrateResult => ({ kind: "error", message: error.message }),
      onSuccess: (result): C.OrchestrateResult => ({ kind: "ok", result }),
    }),
  );
});
