import * as Schema from "effect/Schema";

export const DesignCanvasErrorReason = Schema.Literals([
  "not_found",
  "invalid_input",
  "browser_error",
  "io",
]);
export type DesignCanvasErrorReason = typeof DesignCanvasErrorReason.Type;

const ERROR_HTTP_STATUS: Readonly<Record<DesignCanvasErrorReason, number>> = {
  not_found: 404,
  invalid_input: 400,
  browser_error: 502,
  io: 500,
};

export class DesignCanvasError extends Schema.TaggedError<DesignCanvasError>()(
  "DesignCanvasError",
  {
    reason: DesignCanvasErrorReason,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
  get httpStatus(): number {
    return ERROR_HTTP_STATUS[this.reason];
  }
}

export const makeError = (reason: DesignCanvasErrorReason, err: unknown): DesignCanvasError =>
  new DesignCanvasError({ reason, detail: err instanceof Error ? err.message : String(err) });
