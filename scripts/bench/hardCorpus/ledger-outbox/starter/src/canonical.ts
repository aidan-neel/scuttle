import { createHash } from "node:crypto";
import { fail } from "./errors.ts";

/** Serializes a payload for storage and hashing. */
export const canonicalJson = (value: unknown): string => {
  const text = JSON.stringify(value);
  if (text === undefined) fail("VALIDATION", "payload is not JSON-serializable");
  return text;
};

export const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");
