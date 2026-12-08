import { createHash } from "node:crypto";

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value === null || typeof value !== "object") return value;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    keys.filter((key) => record[key] !== undefined).map((key) => [key, canonicalize(record[key])]),
  );
};

/** SHA-256 of the value's JSON with object keys sorted, so equal values always hash equally. */
export const fingerprint = (value: unknown): string =>
  createHash("sha256")
    .update(JSON.stringify(canonicalize(value === undefined ? null : value)))
    .digest("hex");

/**
 * A task's cache key: its id, its input, and the fingerprint of each direct dependency's output,
 * sorted by dependency id. Keying on outputs (not on dependency keys) gives early cutoff.
 */
export const cacheKey = (
  id: string,
  input: unknown,
  depOutputs: ReadonlyArray<readonly [string, unknown]>,
): string =>
  fingerprint({
    id,
    input: fingerprint(input),
    deps: depOutputs
      .map(([depId, output]) => [depId, fingerprint(output)] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  });
