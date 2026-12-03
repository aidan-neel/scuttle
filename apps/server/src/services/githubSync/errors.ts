import * as Schema from "effect/Schema";

export class GithubSyncError extends Schema.TaggedError<GithubSyncError>()("GithubSyncError", {
  reason: Schema.Literals(["invalid", "not-found"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
