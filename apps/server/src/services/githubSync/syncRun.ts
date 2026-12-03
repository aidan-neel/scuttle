import type { Database } from "bun:sqlite";
import type { AgentIssue } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { forgeGetRaw, type RawForgeResponse } from "../gitForge/forgeRaw.ts";
import type { ForgeTransport } from "../gitForge/pullRequests.ts";
import { applyRemoteIssue, type ApplyContext, markLinkGone } from "./applyIssue.ts";
import {
  classifyFailure,
  issueLocation,
  lowRateLimit,
  nextPageQuery,
  parseIssuePage,
  parseRemoteIssue,
  parseRepo,
} from "./githubApi.ts";
import { type LinkRecord, listUnseenOpenLinks, type RepoKey } from "./linkStore.ts";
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
  readonly shouldContinue: () => boolean;
}

export interface RunResult {
  readonly complete: boolean;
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

const repoFacts = (ctx: RunContext) =>
  request(ctx, basePath(ctx.repo)).pipe(Effect.map((raw) => parseRepo(raw.body)));

const estimateOpen = (ctx: RunContext) =>
  repoFacts(ctx).pipe(
    Effect.map((facts) => facts.openCount),
    Effect.catch((failure) =>
      failure.code === "rate-limited" ? Effect.fail(failure) : Effect.succeed(null),
    ),
  );

const fetchSingle = (ctx: RunContext, link: LinkRecord) =>
  request(ctx, `${basePath(ctx.repo)}/issues/${link.number}`).pipe(
    Effect.map((raw) => ({ kind: "found" as const, raw })),
    Effect.catch((failure) =>
      failure.code === "not-found" || failure.code === "issues-disabled"
        ? Effect.succeed({ kind: "missing" as const })
        : Effect.fail(failure),
    ),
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
    let currentSlug: string | null = null;
    for (const link of unseen) {
      if (!ctx.shouldContinue()) return;
      const result = yield* fetchSingle(ctx, link);
      const nowIso = iso(ctx.nowMs());
      if (result.kind === "missing") {
        markLinkGone(applyContext(ctx, nowIso), link, "deleted");
        continue;
      }
      const remote = parseRemoteIssue(result.raw.body);
      if (remote === null) return yield* invalid("issue");
      const location = issueLocation(remote.htmlUrl);
      if (location !== null && location.slug !== slugOf(ctx.repo)) {
        // A renamed repository redirects too, so compare with the name GitHub uses for it now.
        currentSlug ??= (yield* repoFacts(ctx)).slug ?? slugOf(ctx.repo);
      }
      const moved =
        location !== null &&
        (location.number !== link.number ||
          (location.slug !== slugOf(ctx.repo) && location.slug !== currentSlug));
      if (moved) {
        markLinkGone(applyContext(ctx, nowIso), link, "transferred");
        continue;
      }
      applyRemoteIssue(applyContext(ctx, nowIso), remote, { allowImport: false });
    }
  });

const issuePage = (ctx: RunContext, query: string) =>
  Effect.gen(function* () {
    const raw = yield* request(ctx, `${basePath(ctx.repo)}/issues?${query}`);
    const parsed = parseIssuePage(raw.body);
    if (parsed === null) return yield* invalid("issues");
    return {
      issues: parsed.issues,
      next: nextPageQuery(raw.headers),
      pauseUntilMs: lowRateLimit(raw.headers, ctx.nowMs()),
    };
  });

const fullPass = (ctx: RunContext, rec: SyncRecord) =>
  Effect.gen(function* () {
    let startedAt = rec.fullStartedAt;
    let cursor = rec.fullCursor ?? "page=1";
    let imported = rec.fullImported;
    if (startedAt === null) {
      startedAt = iso(ctx.nowMs());
      cursor = "page=1";
      imported = 0;
      const estimate = rec.fullDone ? rec.openEstimate : yield* estimateOpen(ctx);
      patchSync(
        ctx.db,
        ctx.projectId,
        {
          fullStartedAt: startedAt,
          fullCursor: null,
          fullImported: 0,
          openEstimate: estimate,
          statusKind: rec.fullDone ? rec.statusKind : "importing",
        },
        startedAt,
      );
      ctx.progress();
    }
    let done = false;
    let pauseUntilMs: number | null = null;
    for (
      let fetched = 0;
      fetched < MAX_PAGES_PER_RUN && !done && pauseUntilMs === null && ctx.shouldContinue();
      fetched += 1
    ) {
      const page: Effect.Success<ReturnType<typeof issuePage>> = yield* issuePage(
        ctx,
        `state=open&sort=created&direction=asc&per_page=${PAGE_SIZE}&${cursor}`,
      );
      const nowIso = iso(ctx.nowMs());
      for (const remote of page.issues) {
        const outcome = applyRemoteIssue(applyContext(ctx, nowIso), remote, { allowImport: true });
        if (outcome === "imported") imported += 1;
      }
      done = page.next === null;
      cursor = page.next ?? cursor;
      pauseUntilMs = page.pauseUntilMs;
      patchSync(ctx.db, ctx.projectId, { fullCursor: cursor, fullImported: imported }, nowIso);
      ctx.progress();
    }
    if (done) yield* verifyUnseen(ctx, startedAt);
    if (!done || !ctx.shouldContinue())
      return { complete: false, pauseUntilMs } satisfies RunResult;
    const finishedAt = iso(ctx.nowMs());
    patchSync(
      ctx.db,
      ctx.projectId,
      {
        fullDone: true,
        fullStartedAt: null,
        fullCursor: null,
        lastFullAt: finishedAt,
        since: startedAt,
        probeEtag: null,
      },
      finishedAt,
    );
    return { complete: true, pauseUntilMs } satisfies RunResult;
  });

const incremental = (ctx: RunContext, rec: SyncRecord) =>
  Effect.gen(function* () {
    const runStart = ctx.nowMs();
    const sinceMs = rec.since === null ? 0 : Date.parse(rec.since) - OVERLAP_MS;
    const probe = yield* request(
      ctx,
      `${basePath(ctx.repo)}/issues?state=all&sort=updated&direction=desc&per_page=1`,
      rec.probeEtag ?? undefined,
    );
    const etag = probe.headers.etag ?? null;
    if (probe.status === 304) return { complete: true, pauseUntilMs: null } satisfies RunResult;
    const newest = Array.isArray(probe.body) ? parseIssuePage(probe.body)?.issues[0] : undefined;
    if (newest === undefined || Date.parse(newest.updatedAt) <= sinceMs) {
      patchSync(ctx.db, ctx.projectId, { probeEtag: etag }, iso(runStart));
      return {
        complete: true,
        pauseUntilMs: lowRateLimit(probe.headers, runStart),
      } satisfies RunResult;
    }
    const since = encodeURIComponent(iso(Math.max(0, sinceMs)));
    let cursor = "page=1";
    let done = false;
    let pauseUntilMs: number | null = null;
    let progressedTo = rec.since;
    for (
      let fetched = 0;
      fetched < MAX_PAGES_PER_RUN && !done && pauseUntilMs === null && ctx.shouldContinue();
      fetched += 1
    ) {
      const page: Effect.Success<ReturnType<typeof issuePage>> = yield* issuePage(
        ctx,
        `state=all&since=${since}&sort=updated&direction=asc&per_page=${PAGE_SIZE}&${cursor}`,
      );
      const nowIso = iso(ctx.nowMs());
      for (const remote of page.issues) {
        applyRemoteIssue(applyContext(ctx, nowIso), remote, { allowImport: true });
        progressedTo = remote.updatedAt;
      }
      done = page.next === null;
      cursor = page.next ?? cursor;
      pauseUntilMs = page.pauseUntilMs;
    }
    patchSync(
      ctx.db,
      ctx.projectId,
      done ? { since: iso(runStart), probeEtag: etag } : { since: progressedTo },
      iso(runStart),
    );
    return { complete: done, pauseUntilMs } satisfies RunResult;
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
