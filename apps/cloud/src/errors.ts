import { SettingsSnapshot } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

export class BadRequest extends Schema.TaggedError<BadRequest>()("BadRequest", {
  message: Schema.String,
}) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {
  message: Schema.String,
}) {}

export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {
  message: Schema.String,
}) {}

export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  message: Schema.String,
}) {}

export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", {
  message: Schema.String,
}) {}

export class SettingsConflictError extends Schema.TaggedError<SettingsConflictError>()(
  "SettingsConflictError",
  { message: Schema.String, current: SettingsSnapshot },
) {}

export class PayloadTooLarge extends Schema.TaggedError<PayloadTooLarge>()("PayloadTooLarge", {
  message: Schema.String,
}) {}

export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", {
  message: Schema.String,
}) {}

export class UpstreamFailed extends Schema.TaggedError<UpstreamFailed>()("UpstreamFailed", {
  message: Schema.String,
}) {}

export class NotConfigured extends Schema.TaggedError<NotConfigured>()("NotConfigured", {
  message: Schema.String,
}) {}

export class DatabaseError extends Schema.TaggedError<DatabaseError>()("DatabaseError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Database operation "${this.operation}" failed.`;
  }
}

export type CloudError =
  | BadRequest
  | Unauthorized
  | Forbidden
  | NotFound
  | Conflict
  | SettingsConflictError
  | PayloadTooLarge
  | RateLimited
  | UpstreamFailed
  | NotConfigured
  | DatabaseError;

const STATUS: Record<CloudError["_tag"], number> = {
  BadRequest: 400,
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  Conflict: 409,
  SettingsConflictError: 409,
  PayloadTooLarge: 413,
  RateLimited: 429,
  UpstreamFailed: 502,
  NotConfigured: 503,
  DatabaseError: 500,
};

export const errorResponse = (error: CloudError): Response => {
  const status = STATUS[error._tag];
  if (error._tag === "SettingsConflictError") {
    return Response.json({ error: error.message, current: error.current }, { status });
  }
  if (error._tag === "DatabaseError") {
    return Response.json(
      { error: "The server could not complete the request. Try again." },
      { status },
    );
  }

  return Response.json({ error: error.message }, { status });
};
