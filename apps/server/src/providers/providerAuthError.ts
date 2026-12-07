import * as Schema from "effect/Schema";

export class ProviderAuthError extends Schema.TaggedError<ProviderAuthError>()(
  "ProviderAuthError",
  {
    reason: Schema.Literals(["not_found", "conflict", "invalid"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }

  get httpStatus(): number {
    return this.reason === "not_found" ? 404 : this.reason === "conflict" ? 409 : 400;
  }
}
