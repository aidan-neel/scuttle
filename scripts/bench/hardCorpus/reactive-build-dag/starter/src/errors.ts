export type BuildErrorCode =
  | "DUPLICATE_TASK"
  | "UNKNOWN_TASK"
  | "MISSING_DEPENDENCY"
  | "CYCLE"
  | "ABORTED";

export class BuildError extends Error {
  readonly code: BuildErrorCode;
  readonly cycle: ReadonlyArray<string> | undefined;

  constructor(code: BuildErrorCode, message: string, cycle?: ReadonlyArray<string>) {
    super(message);
    this.name = "BuildError";
    this.code = code;
    this.cycle = cycle;
  }
}
