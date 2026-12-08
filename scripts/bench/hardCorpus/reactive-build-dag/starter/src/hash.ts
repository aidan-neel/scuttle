import { createHash } from "node:crypto";

/** SHA-256 of the value's JSON. */
export const fingerprint = (value: unknown): string =>
  createHash("sha256")
    .update(JSON.stringify(value === undefined ? null : value))
    .digest("hex");

/** A task's cache key: its id, its input, and its direct dependencies' keys. */
export const cacheKey = (
  id: string,
  input: unknown,
  depKeys: ReadonlyArray<readonly [string, unknown]>,
): string => fingerprint({ id, input, deps: depKeys });
