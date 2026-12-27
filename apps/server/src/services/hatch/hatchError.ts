import * as Schema from "effect/Schema";

export class HatchError extends Schema.TaggedError<HatchError>()("HatchError", {
  reason: Schema.Literals(["invalid", "refused", "unauthorized", "unreachable"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
