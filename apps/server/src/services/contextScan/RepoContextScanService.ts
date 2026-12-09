import * as NodePath from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { buildSnapshot, inspectCheckout, reageSnapshot } from "./repoContextScan.ts";
import type { RepoContextSnapshot } from "./snapshot.ts";

export const SCAN_FRESH_MS = 3_000;

interface CacheEntry {
  readonly signature: string;
  readonly snapshot: RepoContextSnapshot;
  readonly checkedAtMs: number;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<RepoContextSnapshot>>();

const refresh = async (cwd: string, nowMs: number): Promise<RepoContextSnapshot> => {
  const { headSha, stated, signature } = await inspectCheckout(cwd);
  const existing = cache.get(cwd);
  if (existing?.signature === signature) {
    const snapshot = reageSnapshot(existing.snapshot, nowMs);
    cache.set(cwd, { signature, snapshot, checkedAtMs: nowMs });
    return snapshot;
  }
  const snapshot = await buildSnapshot({ cwd, headSha, stated, nowMs });
  cache.set(cwd, { signature, snapshot, checkedAtMs: nowMs });
  return snapshot;
};

export const scanRepoContext = (
  cwdInput: string,
  options?: { readonly nowMs?: number; readonly force?: boolean },
): Promise<RepoContextSnapshot> => {
  const cwd = NodePath.resolve(cwdInput);
  const nowMs = options?.nowMs ?? Date.now();
  const cached = cache.get(cwd);
  if (cached && options?.force !== true && nowMs - cached.checkedAtMs < SCAN_FRESH_MS) {
    return Promise.resolve(cached.snapshot);
  }
  const running = inflight.get(cwd);
  if (running !== undefined) return running;
  const started = refresh(cwd, nowMs).finally(() => inflight.delete(cwd));
  inflight.set(cwd, started);
  return started;
};

export const peekRepoContext = (cwdInput: string): RepoContextSnapshot | undefined =>
  cache.get(NodePath.resolve(cwdInput))?.snapshot;

/** Scans ahead of a turn so the synchronous prompt builder finds a fresh scan in `peekRepoContext`. */
export const warmRepoContext = (cwd: string): Effect.Effect<void> =>
  Effect.promise(() => scanRepoContext(cwd).then(() => undefined)).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning(`Skipped the repo context scan of ${cwd}.`, cause),
    ),
  );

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
