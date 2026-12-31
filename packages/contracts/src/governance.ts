import * as Schema from "effect/Schema";

export const PolicyVerdict = Schema.Literals(["deny", "ask", "allow"]);
export type PolicyVerdict = typeof PolicyVerdict.Type;

/** `floor` rules ship with Scuttle and no user rule can loosen them. */
export const PolicyLayer = Schema.Literals(["floor", "user", "builtin"]);
export type PolicyLayer = typeof PolicyLayer.Type;

export const PolicyDecision = Schema.Struct({
  verdict: PolicyVerdict,
  layer: PolicyLayer,
  ruleId: Schema.String,
  reason: Schema.String,
});
export type PolicyDecision = typeof PolicyDecision.Type;

const RulePattern = Schema.Trim.check(Schema.isBetweenLength(1, 500));

/** `*` matches any text. A command rule is matched against each command in a shell line. */
export const PolicyRule = Schema.Struct({
  id: Schema.String.check(Schema.isBetweenLength(1, 100)),
  verdict: PolicyVerdict,
  match: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("command"), pattern: RulePattern }),
    Schema.Struct({ kind: Schema.Literal("tool"), pattern: RulePattern }),
  ]),
});
export type PolicyRule = typeof PolicyRule.Type;

const CapCount = (max: number) => Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: max }));

/** Limits for one run: a thread and every worker under it since the user last started it. */
export const RunCaps = Schema.Struct({
  maxSpendUsd: Schema.Number.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(100_000)),
  maxTurns: CapCount(10_000),
  maxReviewRounds: CapCount(100),
  maxConcurrentWorkers: CapCount(256),
});
export type RunCaps = typeof RunCaps.Type;

export const DEFAULT_RUN_CAPS: RunCaps = {
  maxSpendUsd: 25,
  maxTurns: 60,
  maxReviewRounds: 3,
  maxConcurrentWorkers: 4,
};

export const GovernanceSettings = Schema.Struct({
  rules: Schema.Array(PolicyRule).check(Schema.isMaxLength(200)),
  runCaps: RunCaps,
});
export type GovernanceSettings = typeof GovernanceSettings.Type;

export const DEFAULT_GOVERNANCE_SETTINGS: GovernanceSettings = {
  rules: [],
  runCaps: DEFAULT_RUN_CAPS,
};

export const UpdateGovernanceSettings = Schema.Struct({
  rules: Schema.optionalKey(GovernanceSettings.fields.rules),
  runCaps: Schema.optionalKey(RunCaps),
});
export type UpdateGovernanceSettings = typeof UpdateGovernanceSettings.Type;

export const RunUsage = Schema.Struct({
  spendUsd: Schema.Number,
  turns: Schema.Number,
  reviewRounds: Schema.Number,
  activeWorkers: Schema.Number,
});
export type RunUsage = typeof RunUsage.Type;

export const RunCapKind = Schema.Literals(["spend", "turns", "review_rounds"]);
export type RunCapKind = typeof RunCapKind.Type;

export const RunBudgetPause = Schema.Struct({
  kind: Schema.Literal("budget_paused"),
  cap: RunCapKind,
  used: Schema.Number,
  limit: Schema.Number,
  pausedAt: Schema.String,
  usage: RunUsage,
  caps: RunCaps,
});
export type RunBudgetPause = typeof RunBudgetPause.Type;

export const RunBudgetStatus = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("within"), usage: RunUsage, caps: RunCaps }),
  RunBudgetPause,
]);
export type RunBudgetStatus = typeof RunBudgetStatus.Type;

/** Requests auto mode answered by itself in the last day. */
export const HandledApprovals = Schema.Struct({
  count: Schema.Number,
  rules: Schema.Array(Schema.Struct({ label: Schema.String, count: Schema.Number })),
});
export type HandledApprovals = typeof HandledApprovals.Type;
