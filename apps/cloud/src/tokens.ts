import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { PAIRING_CODE_ALPHABET, PairingCode } from "@scuttle/contracts";

export type TokenKind = "session" | "machine" | "pollSecret" | "deviceCode";

const PREFIX: Record<TokenKind, string> = {
  session: "scs_",
  machine: "scm_",
  pollSecret: "scp_",
  deviceCode: "scd_",
};

export const newToken = (kind: TokenKind): string =>
  `${PREFIX[kind]}${randomBytes(32).toString("base64url")}`;

export const isTokenOf = (kind: TokenKind, value: string): boolean =>
  value.startsWith(PREFIX[kind]);

export const sha256Hex = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Compares secrets in constant time by comparing their digests, so lengths never leak. */
export const secretsEqual = (a: string, b: string): boolean =>
  timingSafeEqual(digest(a), digest(b));

export const newId = (prefix: "usr" | "env"): string =>
  `${prefix}_${randomBytes(12).toString("hex")}`;

/** `randomInt` draws by rejection sampling, so every alphabet character is equally likely. */
export const newPairingCode = (): PairingCode => {
  const chars = Array.from({ length: 8 }, () =>
    PAIRING_CODE_ALPHABET.charAt(randomInt(PAIRING_CODE_ALPHABET.length)),
  ).join("");

  return PairingCode.make(`${chars.slice(0, 4)}-${chars.slice(4)}`);
};
