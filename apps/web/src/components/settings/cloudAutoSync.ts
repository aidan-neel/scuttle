import type { CloudStatus } from "@scuttle/contracts";
import type { CloudAccountLoad } from "@/lib/cloudAccount.ts";
import { relativeAgo } from "./cloudFormat.ts";
import type { PillTone } from "./primitives.tsx";
import type { SyncScope } from "./cloudSync.ts";

export type SyncJob = () => Promise<void>;

export const watchCloudRefresh = (events: EventTarget, refresh: () => void) => {
  events.addEventListener("focus", refresh);
  events.addEventListener("online", refresh);
  refresh();

  return () => {
    events.removeEventListener("focus", refresh);
    events.removeEventListener("online", refresh);
  };
};

export interface SyncQueue {
  readonly request: (job: SyncJob) => void;
  readonly clearPending: () => void;
}

/** Runs one job at a time. A job requested mid-run waits, and a newer request replaces it. */
export const createSyncQueue = (): SyncQueue => {
  let running = false;
  let pending: SyncJob | null = null;

  const drain = async (job: SyncJob) => {
    running = true;
    try {
      await job();
    } finally {
      running = false;
      const next = pending;
      pending = null;
      if (next !== null) void drain(next);
    }
  };

  return {
    request: (job) => {
      if (running) {
        pending = job;
        return;
      }
      void drain(job);
    },
    clearPending: () => {
      pending = null;
    },
  };
};

export type AutoSyncRun =
  | { readonly phase: "idle" }
  | { readonly phase: "syncing" }
  | { readonly phase: "failed"; readonly message: string };

export const activeSyncScope = (load: CloudAccountLoad): SyncScope | null => {
  if (load.kind !== "ready") return null;
  const { account, cloudUrl, sync } = load.status;
  if (account.kind !== "signed-in" || !sync.enabled) return null;

  return { cloudUrl, userId: account.user.id };
};

export interface SyncBadge {
  readonly kind: "off" | "syncing" | "failed" | "synced" | "pending";
  readonly tone: PillTone;
  readonly label: string;
}

export const syncBadge = (status: CloudStatus, run: AutoSyncRun, nowMs = Date.now()): SyncBadge => {
  if (status.account.kind !== "signed-in" || !status.sync.enabled) {
    return { kind: "off", tone: "neutral", label: "Sync off" };
  }
  if (run.phase === "syncing") return { kind: "syncing", tone: "neutral", label: "Syncing…" };
  if (run.phase === "failed") return { kind: "failed", tone: "danger", label: "Error" };

  const ago = relativeAgo(status.sync.lastSyncedAt, nowMs);
  if (ago !== null) return { kind: "synced", tone: "success", label: `Synced ${ago}` };

  return status.sync.version === null
    ? { kind: "pending", tone: "neutral", label: "Not synced yet" }
    : { kind: "synced", tone: "success", label: "Synced" };
};
