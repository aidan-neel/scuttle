import type { CloudUser, PairingCode } from "@scuttle/contracts";
import { newPairingCode } from "../tokens.ts";

/** Shared by device sign-in and machine pairing: `pending → approved → consumed | expired`. */
export type FlowStatus = "pending" | "approved" | "consumed" | "expired";

/** Who is approving a code; both count against the wrong-code limit. */
export interface ApproveCaller {
  readonly user: CloudUser;
  readonly clientIp: string;
}

export const CODE_TTL_MS = 10 * 60_000;

/** Approval moves `expires_at` to at least this far out, so a code approved at the last second still redeems. */
export const APPROVAL_GRACE_MS = 5 * 60_000;

export const POLL_INTERVAL_SECONDS = 5;

/** Finished or abandoned codes are deleted after a day so their codes can be reused. */
export const STALE_AFTER_MS = 24 * 60 * 60_000;

const MAX_CODE_ATTEMPTS = 5;

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Error && error.message.includes("UNIQUE constraint failed");

export const insertWithFreshCode = <A>(insert: (code: PairingCode) => A): A => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return insert(newPairingCode());
    } catch (error) {
      if (attempt >= MAX_CODE_ATTEMPTS || !isUniqueViolation(error)) throw error;
    }
  }
};

/** `expires_at` is the deadline of the current state, so a pending or approved code past it reads as expired. */
export const effectiveStatus = (status: FlowStatus, expiresAt: number, now: number): FlowStatus =>
  (status === "pending" || status === "approved") && expiresAt <= now ? "expired" : status;
