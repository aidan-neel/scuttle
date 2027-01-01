import * as Schema from "effect/Schema";

export class WorktreeServiceError extends Schema.TaggedError<WorktreeServiceError>()(
  "WorktreeServiceError",
  {
    reason: Schema.Literals(["invalid", "not-found", "conflict"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }

  get httpStatus(): number {
    return this.reason === "not-found" ? 404 : this.reason === "conflict" ? 409 : 400;
  }
}

export const invalid = (detail: string) => new WorktreeServiceError({ reason: "invalid", detail });
export const conflict = (detail: string) =>
  new WorktreeServiceError({ reason: "conflict", detail });
export const notFound = (detail: string) =>
  new WorktreeServiceError({ reason: "not-found", detail });
