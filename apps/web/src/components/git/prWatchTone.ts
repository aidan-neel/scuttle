import type { PrWatch } from "@scuttle/contracts";

export type WatchTone = "passed" | "failed" | "pending" | "none" | "merged" | "closed" | "unknown";

export const watchTone = ({ lastSnapshot }: Pick<PrWatch, "lastSnapshot">): WatchTone => {
  if (lastSnapshot === undefined) return "unknown";
  if (lastSnapshot.state !== "open") return lastSnapshot.state;
  if (lastSnapshot.failedChecks > 0) return "failed";
  if (lastSnapshot.pendingChecks > 0) return "pending";
  return lastSnapshot.passedChecks > 0 ? "passed" : "none";
};
