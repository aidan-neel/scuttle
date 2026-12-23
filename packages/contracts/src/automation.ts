import { AgentId, AgentIssueId, ThreadId, ScheduledTaskRunId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { AgentIssueState } from "./agentIssue.ts";
import { ModelSelection } from "./provider.ts";

const Text = Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(2000));
const Hour = Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 23 }));
const Check = Schema.Literals(["tests", "typecheck", "screenshot"]);
const Labels = Schema.Array(Text);
export const Automation = Schema.Struct({
  agentId: AgentId,
  cadence: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("interval"), hours: Schema.Literals([3, 6, 12, 24]) }),
    Schema.Struct({ kind: Schema.Literal("cron"), expression: Text }),
  ]),
  start: Hour,
  end: Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 24 })),
  scuttle: Schema.NullOr(
    Schema.Struct({
      states: Schema.Array(AgentIssueState).check(Schema.isMinLength(1)),
      labels: Labels,
    }),
  ),
  github: Schema.NullOr(Schema.Struct({ host: Text, owner: Text, repo: Text, labels: Labels })),
  action: Schema.Literals(["triage", "comment", "fix"]),
  verification: Schema.Array(Check),
  workerModel: ModelSelection,
  maxWorkers: Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 16 })),
}).check(
  Schema.makeFilter((a) => a.start < a.end && !!(a.scuttle || a.github), {
    expected: "an active window and at least one issue source",
  }),
);
export type Automation = typeof Automation.Type;

const Https = Text.check(
  Schema.makeFilter((value) => URL.canParse(value) && new URL(value).protocol === "https:"),
);
const Issue = Schema.Struct({
  id: AgentIssueId,
  key: Text,
  agentId: AgentId,
  title: Schema.String,
  github: Schema.NullOr(Schema.Struct({ number: Schema.Number, url: Https })),
});
const Evidence = Schema.Struct({ check: Check, summary: Text, url: Schema.optionalKey(Https) });
export const TriageOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("fixed"),
    pr: Https.check(Schema.isPattern(/\/pull\/\d+\/?$/)),
    ci: Schema.Literals(["passed", "pending", "failed", "unknown"]),
    worker: ThreadId,
    evidence: Schema.Array(Evidence),
    reason: Text,
  }),
  Schema.Struct({
    kind: Schema.Literal("needs-info"),
    reason: Text,
    comment: Schema.optionalKey(Https),
  }),
  Schema.Struct({ kind: Schema.Literals(["triaged", "skipped", "failed"]), reason: Text }),
]);
export type TriageOutcome = typeof TriageOutcome.Type;
export const ReportOutcome = Schema.Struct({
  runId: ScheduledTaskRunId,
  issueId: AgentIssueId,
  outcome: TriageOutcome,
});
export type ReportOutcome = typeof ReportOutcome.Type;

export const TriageRun = Schema.Struct({
  config: Automation,
  scanned: Schema.Number,
  issues: Schema.Array(Schema.Struct({ ...Issue.fields, outcome: Schema.NullOr(TriageOutcome) })),
  workers: Schema.Array(ThreadId),
});
export type TriageRun = typeof TriageRun.Type;
