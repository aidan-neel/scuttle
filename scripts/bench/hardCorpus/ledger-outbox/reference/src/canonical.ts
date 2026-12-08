import { createHash } from "node:crypto";
import { fail } from "./errors.ts";

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, inner]) => inner !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(entries.map(([key, inner]) => [key, canonicalize(inner)]));
};

/** JSON with object keys sorted at every depth, so equal payloads always serialize identically. */
export const canonicalJson = (value: unknown): string => {
  const text = JSON.stringify(canonicalize(value));
  if (text === undefined) fail("VALIDATION", "payload is not JSON-serializable");
  return text;
};

export const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");
