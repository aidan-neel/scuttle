import * as Schema from "effect/Schema";

export const DEFAULT_EXTERNAL_SKILL_CHECK_HOURS = 24;
export const MAX_EXTERNAL_SKILL_CHECK_HOURS = 24 * 30;

/** `slash` runs only when its command is typed. `always` is also listed to every agent and thread. */
export const ExternalSkillActivation = Schema.Literals(["slash", "always"]);
export type ExternalSkillActivation = typeof ExternalSkillActivation.Type;

export const ExternalSkillState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("current") }),
  Schema.Struct({ kind: Schema.Literal("update-available"), commit: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("dirty"), changedFiles: Schema.Array(Schema.String) }),
  Schema.Struct({ kind: Schema.Literal("missing") }),
  Schema.Struct({ kind: Schema.Literal("error"), detail: Schema.String }),
]);
export type ExternalSkillState = typeof ExternalSkillState.Type;

export const ExternalSkill = Schema.Struct({
  id: Schema.String,
  repoUrl: Schema.String,
  branch: Schema.String,
  activation: ExternalSkillActivation,
  autoUpdate: Schema.Boolean,
  checkIntervalHours: Schema.Number,
  /** The commit updates hold at, or null when the skill follows its branch. */
  pinnedCommit: Schema.NullOr(Schema.String),
  commit: Schema.String,
  path: Schema.String,
  lastCheckedAt: Schema.NullOr(Schema.String),
  state: ExternalSkillState,
});
export type ExternalSkill = typeof ExternalSkill.Type;

export const ExternalSkillList = Schema.Array(ExternalSkill);
export type ExternalSkillList = typeof ExternalSkillList.Type;

const CheckIntervalHours = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_EXTERNAL_SKILL_CHECK_HOURS }),
);

export const AddExternalSkillInput = Schema.Struct({
  repoUrl: Schema.String,
  /** Defaults to the repository's name. */
  id: Schema.optionalKey(Schema.String),
  /** Defaults to the repository's default branch. */
  branch: Schema.optionalKey(Schema.String),
  activation: Schema.optionalKey(ExternalSkillActivation),
  autoUpdate: Schema.optionalKey(Schema.Boolean),
  checkIntervalHours: Schema.optionalKey(CheckIntervalHours),
});
export type AddExternalSkillInput = typeof AddExternalSkillInput.Type;

export const UpdateExternalSkillInput = Schema.Struct({
  activation: Schema.optionalKey(ExternalSkillActivation),
  autoUpdate: Schema.optionalKey(Schema.Boolean),
  checkIntervalHours: Schema.optionalKey(CheckIntervalHours),
  /** True holds the skill at its current commit. False lets it follow its branch again. */
  pinned: Schema.optionalKey(Schema.Boolean),
});
export type UpdateExternalSkillInput = typeof UpdateExternalSkillInput.Type;

export const CheckExternalSkillInput = Schema.Struct({
  /** Moves a pinned skill to the newest commit and pins it there. Never overwrites local edits. */
  force: Schema.optionalKey(Schema.Boolean),
});
export type CheckExternalSkillInput = typeof CheckExternalSkillInput.Type;
