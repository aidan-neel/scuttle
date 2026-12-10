import * as Schema from "effect/Schema";

export const SKILL_EXTRA_DIRS_MAX = 16;

export const SkillLoadError = Schema.Struct({
  path: Schema.String,
  reason: Schema.String,
});
export type SkillLoadError = typeof SkillLoadError.Type;

export const SkillSourcesState = Schema.Struct({
  personalDir: Schema.String,
  extraDirs: Schema.Array(Schema.String),
  errors: Schema.Array(SkillLoadError),
});
export type SkillSourcesState = typeof SkillSourcesState.Type;

const SkillDirPath = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096));

export const UpdateSkillSourcesInput = Schema.Struct({
  extraDirs: Schema.Array(SkillDirPath).check(Schema.isMaxLength(SKILL_EXTRA_DIRS_MAX)),
});
export type UpdateSkillSourcesInput = typeof UpdateSkillSourcesInput.Type;
