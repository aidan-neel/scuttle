import * as Schema from "effect/Schema";

export class SkillsHubError extends Schema.TaggedError<SkillsHubError>()("SkillsHubError", {
  reason: Schema.Literals(["invalid", "not-found", "sync-failed"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
