import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export type PrPollingErrorReason = "invalid" | "not-found" | "conflict" | "command-failed";

export class PrPollingError extends Schema.TaggedError<PrPollingError>()("PrPollingError", {
  reason: Schema.Literals(["invalid", "not-found", "conflict", "command-failed"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export const fail = (reason: PrPollingErrorReason, detail: string) =>
  Effect.fail(new PrPollingError({ reason, detail }));
