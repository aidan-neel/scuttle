import type { Database } from "bun:sqlite";
import type { AgentIssue } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { forgeGetRaw, type RawForgeResponse } from "../gitForge/forgeRaw.ts";
import type { ForgeTransport } from "../gitForge/pullRequests.ts";
import { applyRemoteIssue, type ApplyContext, markLinkGone } from "./applyIssue.ts";
import {
  classifyFailure,
  hasNextPage,
  lowRateLimit,
  parseIssuePage,
  parseRemoteIssue,
} from "./githubApi.ts";
import { listUnseenOpenLinks, type RepoKey } from "./linkStore.ts";
import { patchSync, type SyncRecord } from "./syncStore.ts";

export class SyncFailure extends Schema.TaggedError<SyncFailure>()("SyncFailure", {
  code: Schema.Literals([
    "rate-limited",
    "not-found",
    "forbidden",
    "issues-disabled",
    "network",
    "server",
    "invalid-response",
  ]),
  detail: Schema.String,
  loginExpired: Schema.Boolean,
  retryAtMs: Schema.NullOr(Schema.Number),
}) {
  override get message(): string {
    return this.detail;
  }
}

export const PAGE_SIZE = 100;
export const MAX_PAGES_PER_RUN = 25;
export const MAX_VERIFY_PER_RUN = 40;
export const OVERLAP_MS = 5 * 60_000;
export const FULL_PASS_EVERY_MS = 6 * 60 * 60_000;

export interface RunContext {
  readonly db: Database;
  readonly transport: ForgeTransport;
  readonly nowMs: () => number;
  readonly projectId: string;
  readonly agentId: string;
  readonly repo: RepoKey;
  readonly publish: (issue: AgentIssue) => void;
  readonly progress: () => void;
}

export interface RunResult {
  readonly more: boolean;
  readonly changed: boolean;
  readonly pauseUntilMs: number | null;
}

const iso = (ms: number): string => new Date(ms).toISOString();

const slugOf = (repo: RepoKey): string => `${repo.owner}/${repo.repo}`;

const basePath = (repo: RepoKey): string =>
  `repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;

const request = (ctx: RunContext, path: string, etag?: string) =>
  forgeGetRaw(ctx.transport, path, etag !== undefined ? { etag } : undefined).pipe(
    Effect.mapError((error) => {
      const failure = classifyFailure(
        { status: error.status, headers: {}, body: null },
        slugOf(ctx.repo),
        ctx.repo.host,
        ctx.nowMs(),
      );
      return new SyncFailure({
        ...failure,
        detail: error.status === 0 ? error.detail : failure.detail,
      });
    }),
    Effect.flatMap((raw): Effect.Effect<RawForgeResponse, SyncFailure> => {
      if (raw.status === 304 || (raw.status >= 200 && raw.status < 300)) return Effect.succeed(raw);
      return Effect.fail(
        new SyncFailure(classifyFailure(raw, slugOf(ctx.repo), ctx.repo.host, ctx.nowMs())),
      );
    }),
  );

const applyContext = (ctx: RunContext, nowIso: string): ApplyContext => ({
  db: ctx.db,
  projectId: ctx.projectId,
  agentId: ctx.agentId,
  repo: ctx.repo,
  now: nowIso,
  publish: ctx.publish,
});

const invalid = (what: string) =>
  new SyncFailure({
    code: "invalid-response",
    detail: `GitHub returned an unexpected ${what} response.`,
    loginExpired: false,
    retryAtMs: null,
  });

const estimateOpen = (ctx: RunContext) =>
  request(ctx, basePath(ctx.repo)).pipe(
    Effect.map((raw) => {
      const count =
        typeof raw.body === "object" && raw.body !== null && "open_issues_count" in raw.body
          ? raw.body.open_issues_count
          : null;
      return typeof count === "number" ? count : null;
    }),
    Effect.catch(() => Effect.succeed(null)),
  );

const verifyUnseen = (ctx: RunContext, passStartedAt: string) =>
  Effect.gen(function* () {
    const unseen = listUnseenOpenLinks(
      ctx.db,
      ctx.projectId,
      ctx.repo,
      passStartedAt,
      MAX_VERIFY_PER_RUN,
    );
    let changed = false;
    for (const link of unseen) {
      const nowIso = iso(ctx.nowMs());
      const exit = yield* request(ctx, `${basePath(ctx.repo)}/issues/${link.number}`).pipe(
        Effect.map((raw) => ({ kind: "found" as const, raw })),
        Effect.catch((failure) =>
          failure.code === "not-found" || failure.code === "issues-disabled"
            ? Effect.succeed({ kind: "missing" as const })
            : Effect.fail(failure),
        ),
      );
      if (exit.kind === "missing") {
        markLinkGone(applyContext(ctx, nowIso), link, "deleted");
        changed = true;
        continue;
      }
      const remote = parseRemoteIssue(exit.raw.body);
      if (remote === null) return yield* invalid("issue");
      const expected = `/${ctx.repo.owner}/${ctx.repo.repo}/issues/${link.number}`.toLowerCase();
      const actual = (() => {
        try {
          return new URL(remote.htmlUrl).pathname.toLowerCase();
        } catch {
          return expected;
        }
      })();
      if (actual !== expected) {
        markLinkGone(applyContext(ctx, nowIso), link, "transferred");
        changed = true;
        continue;
      }
      const outcome = applyRemoteIssue(applyContext(ctx, nowIso), remote, { allowImport: false });
      if (outcome === "updated") changed = true;
    }
    return changed;
  });

const fullPass = (ctx: RunContext, rec: SyncRecord) =>
  Effect.gen(function* () {
    let startedAt = rec.fullStartedAt;
    let page = rec.fullNextPage;
    let imported = rec.fullImported;
    let changed = false;
    if (startedAt === null) {
      startedAt = iso(ctx.nowMs());
      page = 1;
      imported = 0;
      const estimate = rec.fullDone ? rec.openEstimate : yield* estimateOpen(ctx);
      patchSync(
        ctx.db,
        ctx.projectId,
        {
          fullStartedAt: startedAt,
          fullNextPage: 1,
          fullImported: 0,
          openEstimate: estimate,
          statusKind: rec.fullDone ? rec.statusKind : "importing",
        },
        startedAt,
      );
      ctx.progress();
    }
    const path = basePath(ctx.repo);
    let done = false;
    let pauseUntilMs: number | null = null;
    for (
      let fetched = 0;
      fetched < MAX_PAGES_PER_RUN && !done && pauseUntilMs === null;
      fetched += 1
    ) {
      const raw = yield* request(
        ctx,
        `${path}/issues?state=open&sort=created&direction=asc&per_page=${PAGE_SIZE}&page=${page}`,
      );
      const parsed = parseIssuePage(raw.body);
      if (parsed === null) return yield* invalid("issues");
      const nowIso = iso(ctx.nowMs());
      for (const remote of parsed.issues) {
        const outcome = applyRemoteIssue(applyContext(ctx, nowIso), remote, { allowImport: true });
        if (outcome === "imported") imported += 1;
        if (outcome === "imported" || outcome === "updated") changed = true;
      }
      done = !hasNextPage(raw.headers);
      page += 1;
      pauseUntilMs = lowRateLimit(raw.headers, ctx.nowMs());
      patchSync(ctx.db, ctx.projectId, { fullNextPage: page, fullImported: imported }, nowIso);
      ctx.progress();
    }
    if (!done) return { more: pauseUntilMs === null, changed, pauseUntilMs } satisfies RunResult;
    if (yield* verifyUnseen(ctx, startedAt)) changed = true;
    const finishedAt = iso(ctx.nowMs());
    patchSync(
      ctx.db,
      ctx.projectId,
      {
        fullDone: true,
        fullStartedAt: null,
        fullNextPage: 1,
        lastFullAt: finishedAt,
        since: startedAt,
        probeEtag: null,
      },
      finishedAt,
    );
    return { more: false, changed, pauseUntilMs } satisfies RunResult;
  });

const incremental = (ctx: RunContext, rec: SyncRecord) =>
  Effect.gen(function* () {
    const path = basePath(ctx.repo);
    const runStart = ctx.nowMs();
    const sinceMs = rec.since === null ? 0 : Date.parse(rec.since) - OVERLAP_MS;
    const probe = yield* request(
      ctx,
      `${path}/issues?state=all&sort=updated&direction=desc&per_page=1`,
      rec.probeEtag ?? undefined,
    );
    const etag = probe.headers.etag ?? null;
    if (probe.status === 304)
      return { more: false, changed: false, pauseUntilMs: null } satisfies RunResult;
    const newest = Array.isArray(probe.body) ? parseIssuePage(probe.body)?.issues[0] : undefined;
    if (newest === undefined || Date.parse(newest.updatedAt) <= sinceMs) {
      patchSync(ctx.db, ctx.projectId, { probeEtag: etag }, iso(runStart));
      return {
        more: false,
        changed: false,
        pauseUntilMs: lowRateLimit(probe.headers, runStart),
      } satisfies RunResult;
    }
    let changed = false;
    let page = 1;
    let done = false;
    let pauseUntilMs: number | null = null;
    let progressedTo = rec.since;
    for (
      let fetched = 0;
      fetched < MAX_PAGES_PER_RUN && !done && pauseUntilMs === null;
      fetched += 1
    ) {
      const raw = yield* request(
        ctx,
        `${path}/issues?state=all&since=${encodeURIComponent(iso(Math.max(0, sinceMs)))}&sort=updated&direction=asc&per_page=${PAGE_SIZE}&page=${page}`,
      );
      const parsed = parseIssuePage(raw.body);
      if (parsed === null) return yield* invalid("issues");
      const nowIso = iso(ctx.nowMs());
      for (const remote of parsed.issues) {
        const outcome = applyRemoteIssue(applyContext(ctx, nowIso), remote, { allowImport: true });
        if (outcome === "imported" || outcome === "updated") changed = true;
        progressedTo = remote.updatedAt;
      }
      done = !hasNextPage(raw.headers);
      page += 1;
      pauseUntilMs = lowRateLimit(raw.headers, ctx.nowMs());
    }
    if (done) {
      patchSync(ctx.db, ctx.projectId, { since: iso(runStart), probeEtag: etag }, iso(runStart));
    } else {
      patchSync(ctx.db, ctx.projectId, { since: progressedTo }, iso(runStart));
    }
    return { more: !done && pauseUntilMs === null, changed, pauseUntilMs } satisfies RunResult;
  });

export const runSyncPass = (
  ctx: RunContext,
  rec: SyncRecord,
  options: { readonly forceFull: boolean },
) => {
  const passDue =
    rec.fullStartedAt !== null ||
    !rec.fullDone ||
    options.forceFull ||
    rec.lastFullAt === null ||
    ctx.nowMs() - Date.parse(rec.lastFullAt) >= FULL_PASS_EVERY_MS;
  return passDue ? fullPass(ctx, rec) : incremental(ctx, rec);
};
