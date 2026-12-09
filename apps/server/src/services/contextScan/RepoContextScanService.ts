import * as NodePath from "node:path";
import type { Thread } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SCAN_DEADLINE_MS } from "./gitDate.ts";
import { buildSnapshot, inspectCheckout, reageSnapshot } from "./repoContextScan.ts";
import type { RepoContextSnapshot } from "./snapshot.ts";

export const SCAN_FRESH_MS = 3_000;
export const MAX_CACHED_CHECKOUTS = 64;

interface CacheEntry {
  readonly signature: string;
  readonly snapshot: RepoContextSnapshot;
  readonly checkedAtMs: number;
}

interface Inflight {
  readonly force: boolean;
  readonly promise: Promise<RepoContextSnapshot>;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Inflight>();

const readCache = (cwd: string): CacheEntry | undefined => {
  const entry = cache.get(cwd);
  if (entry === undefined) return undefined;
  cache.delete(cwd);
  cache.set(cwd, entry);
  return entry;
};

const writeCache = (cwd: string, entry: CacheEntry): void => {
  cache.delete(cwd);
  cache.set(cwd, entry);
  for (const oldest of cache.keys()) {
    if (cache.size <= MAX_CACHED_CHECKOUTS) break;
    cache.delete(oldest);
  }
};

const refresh = async (
  cwd: string,
  nowMs: number,
  force: boolean,
): Promise<RepoContextSnapshot> => {
  const deadlineAtMs = Date.now() + SCAN_DEADLINE_MS;
  const { headSha, stated, signature } = await inspectCheckout(cwd, deadlineAtMs);
  const existing = cache.get(cwd);
  if (!force && existing?.signature === signature) {
    const snapshot = reageSnapshot(existing.snapshot, nowMs);
    writeCache(cwd, { signature, snapshot, checkedAtMs: nowMs });
    return snapshot;
  }
  const snapshot = await buildSnapshot({ cwd, headSha, stated, nowMs, deadlineAtMs });
  if (!snapshot.incomplete) {
    writeCache(cwd, { signature, snapshot, checkedAtMs: nowMs });
    return snapshot;
  }
  const lastComplete = existing !== undefined && !existing.snapshot.incomplete;
  const kept = lastComplete ? reageSnapshot(existing.snapshot, nowMs) : snapshot;
  writeCache(cwd, { signature: `deadline:${signature}`, snapshot: kept, checkedAtMs: nowMs });
  return kept;
};

/** `force` skips the freshness window and the stat signature, so edited content is always re-read. */
export const scanRepoContext = (
  cwdInput: string,
  options?: { readonly nowMs?: number; readonly force?: boolean },
): Promise<RepoContextSnapshot> => {
  const cwd = NodePath.resolve(cwdInput);
  const nowMs = options?.nowMs ?? Date.now();
  const force = options?.force === true;
  const cached = readCache(cwd);
  if (cached && !force && nowMs - cached.checkedAtMs < SCAN_FRESH_MS) {
    return Promise.resolve(cached.snapshot);
  }
  const running = inflight.get(cwd);
  if (running !== undefined && (!force || running.force)) return running.promise;
  const settled = running?.promise.then(
    () => undefined,
    () => undefined,
  );
  const promise = (settled ?? Promise.resolve())
    .then(() => refresh(cwd, nowMs, force))
    .finally(() => {
      if (inflight.get(cwd)?.promise === promise) inflight.delete(cwd);
    });
  inflight.set(cwd, { force, promise });
  return promise;
};

type ThreadLocation = Pick<Thread, "cwd" | "environment">;

/** A thread bound to a linked environment keeps its checkout on another machine, so there is nothing to scan here. */
export const peekRepoContext = (thread: ThreadLocation): RepoContextSnapshot | undefined =>
  thread.environment === undefined ? readCache(NodePath.resolve(thread.cwd))?.snapshot : undefined;

/** Scans ahead of a turn so the synchronous prompt builder finds a fresh scan in `peekRepoContext`. */
export const warmRepoContext = (thread: ThreadLocation): Effect.Effect<void> => {
  if (thread.environment !== undefined) return Effect.void;
  const cached = readCache(NodePath.resolve(thread.cwd));
  if (cached !== undefined && Date.now() - cached.checkedAtMs < SCAN_FRESH_MS) return Effect.void;
  return Effect.promise(() => scanRepoContext(thread.cwd).then(() => undefined)).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning(`Skipped the repo context scan of ${thread.cwd}.`, cause),
    ),
  );
};

export const clearRepoContextCache = (): void => {
  cache.clear();
  inflight.clear();
};

export class RepoContextScanService extends Context.Service<
  RepoContextScanService,
  {
    readonly scan: (
      cwd: string,
      options?: { readonly force?: boolean },
    ) => Effect.Effect<RepoContextSnapshot>;
  }
>()("scuttle/server/RepoContextScanService") {}

export const layer = Layer.succeed(RepoContextScanService, {
  scan: Effect.fn("RepoContextScanService.scan")((cwd: string, options) =>
    Effect.promise(() => scanRepoContext(cwd, options)),
  ),
});
