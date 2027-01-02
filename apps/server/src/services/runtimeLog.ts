import { PolicyLayer, PolicyVerdict, RunCapKind } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const Id = Schema.String.check(Schema.isUUID());
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const WakeupReason = Schema.Literals([
  "stop_all",
  "worker_settled",
  "all_workers_settled",
  "approval_pending",
]);
const RuntimeEvent = Schema.Union([
  Schema.Struct({ event: Schema.Literal("session.reset"), threadId: Id, turnId: Id }),
  Schema.Struct({ event: Schema.Literal("turn.started"), threadId: Id, turnId: Id }),
  Schema.Struct({
    event: Schema.Literal("turn.finished"),
    threadId: Id,
    turnId: Id,
    status: Schema.Literals(["completed", "interrupted", "failed"]),
    reason: Schema.Literals([
      "completed",
      "aborted",
      "superseded",
      "provider_interrupted",
      "time_limit",
      "run_limit",
      "turn_error",
      "restart",
    ]),
    durationMs: Count,
  }),
  Schema.Struct({
    event: Schema.Literal("run.paused"),
    threadId: Id,
    cap: RunCapKind,
    used: Schema.Number,
    limit: Schema.Number,
  }),
  Schema.Struct({
    event: Schema.Literal("workers.stopped"),
    threadId: Id,
    stoppedCount: Count,
    delegationIds: Schema.Array(Id),
  }),
  Schema.Struct({
    event: Schema.Literals(["worker.resumed", "worker.model_fallback"]),
    threadId: Id,
    delegationId: Id,
  }),
  Schema.Struct({ event: Schema.Literal("thread.resumed"), threadId: Id, queued: Schema.Boolean }),
  Schema.Struct({
    event: Schema.Literal("worker.reconciled"),
    threadId: Id,
    delegationId: Id,
    status: Schema.Literals(["completed", "interrupted", "failed"]),
  }),
  Schema.Struct({
    event: Schema.Literals(["approval.auto_resolved", "approval.escalated"]),
    threadId: Id,
    approvalId: Id,
    verdict: PolicyVerdict,
    layer: PolicyLayer,
    ruleId: Schema.String,
    reason: Schema.String,
  }),
  Schema.Struct({
    event: Schema.Literal("approval.resolved"),
    threadId: Id,
    approvalId: Id,
    kind: Schema.Literals(["permission", "question"]),
    outcome: Schema.Literals(["allowed", "denied", "dismissed", "answered", "selected"]),
  }),
  Schema.Struct({
    event: Schema.Literals(["wakeup.queued", "wakeup.sent"]),
    threadId: Id,
    reason: WakeupReason,
  }),
]);

const decodeEvent = Schema.decodeUnknownOption(RuntimeEvent, { onExcessProperty: "error" });

export const logRuntimeEvent = (event: typeof RuntimeEvent.Type): void => {
  const decoded = decodeEvent(event);
  if (decoded._tag === "None") return;

  const fields = Object.entries(decoded.value).map(([key, value]) => `${key}=${value}`);
  console.info(`${new Date().toISOString()} [scuttle] ${fields.join(" ")}`);
};
