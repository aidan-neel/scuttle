import * as NodeCrypto from "node:crypto";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;

export const createToken = (): string => NodeCrypto.randomBytes(32).toString("base64url");

export const parseToken = (text: string | null): string | null => {
  const token = text?.trim() ?? "";
  return TOKEN_PATTERN.test(token) ? token : null;
};

export const digest = (text: string): Buffer =>
  NodeCrypto.createHash("sha256").update(text).digest();

/** Compares digests, so neither the length nor the matching prefix shows in the timing. */
export const sameSecret = (presented: string, expected: string): boolean =>
  NodeCrypto.timingSafeEqual(digest(presented), digest(expected));

export const signWith = (key: string, message: string): string =>
  NodeCrypto.createHmac("sha256", key).update(message).digest("base64url");

export const bearerToken = (authorization: string | null): string | null =>
  /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? "")?.[1] ?? null;
