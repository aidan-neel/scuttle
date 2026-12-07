import * as Schema from "effect/Schema";

export class CloudUnavailableError extends Schema.TaggedError<CloudUnavailableError>()(
  "CloudUnavailableError",
  { cloudUrl: Schema.String },
) {
  override get message(): string {
    return `Scuttle Connect is unreachable at ${this.cloudUrl}.`;
  }
}

export class CloudSignedOutError extends Schema.TaggedError<CloudSignedOutError>()(
  "CloudSignedOutError",
  {},
) {
  override get message(): string {
    return "Sign in to Scuttle Connect first.";
  }
}

export class CloudRequestError extends Schema.TaggedError<CloudRequestError>()(
  "CloudRequestError",
  { status: Schema.Number, detail: Schema.String, body: Schema.optionalKey(Schema.Unknown) },
) {
  override get message(): string {
    return this.detail;
  }
}

export type CloudError = CloudUnavailableError | CloudSignedOutError | CloudRequestError;
