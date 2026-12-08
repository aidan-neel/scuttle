import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => [key, canonicalize(record[key])]),
  );
};

export const canonicalJson = (value: unknown): string => JSON.stringify(canonicalize(value));

export const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

export const hmacBase64Url = (secret: string, text: string): string =>
  createHmac("sha256", secret).update(text).digest("base64url");

export const toBase64Url = (text: string): string =>
  Buffer.from(text, "utf8").toString("base64url");

const BASE64URL = /^[A-Za-z0-9_-]*$/;

export const fromBase64Url = (text: string): string | null =>
  BASE64URL.test(text) ? Buffer.from(text, "base64url").toString("utf8") : null;

/** Compares two strings in time that depends only on their lengths, never on where they differ. */
export const constantTimeEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
};
