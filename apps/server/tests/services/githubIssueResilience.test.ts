import { afterEach, describe, expect, it } from "bun:test";
import {
  type Harness,
  makeHarness,
  MINUTE,
  START_MS,
  syncNow,
  syncRows,
} from "../support/githubSyncHarness.ts";

const retryAtOf = async (h: Harness): Promise<number> => {
  const { status } = await h.status("p1");
  if (status.kind !== "error" || status.retryAt === undefined)
    throw new Error(`no retry in ${status.kind}`);
  return Date.parse(status.retryAt);
};

describe("GitHub issue sync resilience", () => {
  let h: Harness;
  afterEach(async () => {
    await h.dispose();
  });

  const seed = (options: Parameters<typeof makeHarness>[0] = {}, count = 2) => {
    h = makeHarness(options);
    for (let n = 1; n <= count; n += 1) h.gh.add({ number: n });
    h.project("p1", "/repo/p1");
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
  };

  describe("rate limits", () => {
    it("honors Retry-After and makes no request until it passes", async () => {
      seed();
      h.gh.scripted.push({ match: /issues\?/, status: 403, headers: { "retry-after": "120" } });
      const status = await syncNow(h, "p1");
      expect(status.status).toMatchObject({ kind: "error", code: "rate-limited" });
      expect(await retryAtOf(h)).toBeGreaterThanOrEqual(START_MS + 120_000);

      const before = h.gh.requests.length;
      h.advance(MINUTE);
      await h.tick();
      expect(h.gh.requests).toHaveLength(before);
      h.advance(2 * MINUTE);
      await h.tick();
      expect((await h.status("p1")).status.kind).toBe("synced");
      expect(h.issues("a1")).toHaveLength(2);
    });

    it("waits for the rate-limit reset time when the quota is spent", async () => {
      seed();
      const reset = (START_MS + 5 * MINUTE) / 1000;
      h.gh.scripted.push({
        match: /issues\?/,
        status: 403,
        headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) },
        body: { message: "API rate limit exceeded" },
      });
      await syncNow(h, "p1");
      expect(await retryAtOf(h)).toBeGreaterThanOrEqual(reset * 1000);
    });

    it("treats a bare 429 as a one-minute pause", async () => {
      seed();
      h.gh.scripted.push({ match: /issues\?/, status: 429 });
      await syncNow(h, "p1");
      expect(await retryAtOf(h)).toBeGreaterThanOrEqual(START_MS + MINUTE);
    });

    it("slows down before the quota runs out", async () => {
      seed();
      h.gh.remaining = 4;
      const reset = (START_MS + 20 * MINUTE) / 1000;
      h.gh.resetEpoch = reset;
      const status = await syncNow(h, "p1");
      if (status.status.kind !== "synced") throw new Error(status.status.kind);
      expect(Date.parse(status.status.nextCheckAt!)).toBeGreaterThanOrEqual(reset * 1000);
    });

    it("distinguishes a refused account from a rate limit", async () => {
      seed();
      h.gh.scripted.push({
        match: /issues\?/,
        status: 403,
        body: { message: "Resource not accessible" },
      });
      expect((await syncNow(h, "p1")).status).toMatchObject({ kind: "error", code: "forbidden" });
    });
  });

  describe("failures and backoff", () => {
    it("backs off exponentially on repeated server errors", async () => {
      seed();
      h.gh.scripted.push({ match: /issues\?/, status: 500, times: 3 });
      const delays: number[] = [];
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await syncNow(h, "p1");
        delays.push((await retryAtOf(h)) - h.clock.ms);
        h.advance(10_000);
      }
      expect(delays).toEqual([MINUTE, 2 * MINUTE, 4 * MINUTE]);
    });

    it("resets the backoff after a success", async () => {
      seed();
      h.gh.scripted.push({ match: /issues\?/, status: 500, times: 2 });
      await syncNow(h, "p1");
      h.advance(10_000);
      await syncNow(h, "p1");
      h.advance(10_000);
      await syncNow(h, "p1");
      expect(syncRows(h, "SELECT consecutive_failures AS n FROM github_issue_sync")[0]).toEqual({
        n: 0,
      });
    });

    it("explains how to fix a missing repository and disabled issues", async () => {
      seed();
      h.gh.scripted.push({ match: /issues\?/, status: 404 });
      const missing = (await syncNow(h, "p1")).status;
      expect(missing).toMatchObject({ kind: "error", code: "not-found" });
      expect(JSON.stringify(missing)).toContain("acme/widgets");
      h.advance(MINUTE);
      h.gh.scripted.push({ match: /issues\?/, status: 410 });
      expect((await syncNow(h, "p1")).status).toMatchObject({
        kind: "error",
        code: "issues-disabled",
      });
    });

    it("reports an unexpected response shape as an error and recovers", async () => {
      seed();
      h.gh.scripted.push({ match: /issues\?/, status: 200, body: { not: "a list" } });
      expect((await syncNow(h, "p1")).status).toMatchObject({
        kind: "error",
        code: "invalid-response",
      });
      h.advance(MINUTE);
      expect((await syncNow(h, "p1")).status.kind).toBe("synced");
    });
  });

  describe("login", () => {
    it("waits for a login when none is configured", async () => {
      seed({ withLogin: false });
      const status = (await syncNow(h, "p1")).status;
      expect(status.kind).toBe("waiting-login");
      expect(JSON.stringify(status)).toContain("gh auth login");
      expect(h.gh.requests).toHaveLength(0);
    });

    it("reports an expired login and resumes after the user logs in again", async () => {
      seed();
      await syncNow(h, "p1");
      h.gh.scripted.push({ match: /issues\?/, status: 401, body: { message: "Bad credentials" } });
      h.advance(7 * MINUTE);
      await h.tick();
      const status = (await h.status("p1")).status;
      expect(status).toMatchObject({ kind: "waiting-login" });
      expect(JSON.stringify(status)).toContain("rejected the login");
      h.advance(3 * MINUTE);
      await h.tick();
      expect((await h.status("p1")).status.kind).toBe("synced");
    });
  });

  describe("pacing", () => {
    it("checks about every minute while the project is active and slower when idle", async () => {
      h = makeHarness();
      h.gh.add({ number: 1 });
      h.project("active", "/repo/active");
      h.agent("a-active", "active", new Date(START_MS).toISOString());
      h.project("idle", "/repo/idle");
      h.agent("a-idle", "idle", "2026-01-01T00:00:00Z");
      h.db
        .prepare("UPDATE threads SET updated_at = ? WHERE project_id = 'idle'")
        .run("2026-01-01T00:00:00Z");
      await syncNow(h, "active");
      h.advance(10_000);
      await syncNow(h, "idle");
      const next = (id: string) =>
        syncRows(
          h,
          `SELECT next_attempt_at AS at FROM github_issue_sync WHERE project_id = '${id}'`,
        )[0]!.at as string;
      expect(Date.parse(next("active")) - START_MS).toBe(MINUTE);
      expect(Date.parse(next("idle")) - h.clock.ms).toBe(5 * MINUTE);
    });

    it("adds jitter to the schedule", async () => {
      seed({ service: { random: () => 0 } });
      await syncNow(h, "p1");
      const low = Date.parse(
        syncRows(h, "SELECT next_attempt_at AS at FROM github_issue_sync")[0]!.at as string,
      );
      expect(low - START_MS).toBe(Math.round(5 * MINUTE * 0.85));
    });

    it("does not refetch after a restart until the saved time is due", async () => {
      seed();
      await syncNow(h, "p1");
      await h.restart();
      const before = h.gh.requests.length;
      h.advance(10_000);
      await h.tick(3);
      expect(h.gh.requests).toHaveLength(before);
    });

    it("limits how many projects a single tick starts after a restart", async () => {
      h = makeHarness({ service: { maxConcurrent: 2 } });
      for (let n = 0; n < 12; n += 1) {
        h.project(`p${n}`, `/repo/p${n}`, "https://example.org/x/y.git");
        h.agent(`a${n}`, `p${n}`, "2026-01-01T00:00:00Z");
      }
      await h.tick();
      const done = syncRows(
        h,
        "SELECT project_id FROM github_issue_sync WHERE status_kind != 'pending'",
      );
      expect(done.length).toBeLessThanOrEqual(4);
      await h.tick(4);
      expect(
        syncRows(h, "SELECT project_id FROM github_issue_sync WHERE status_kind = 'pending'"),
      ).toHaveLength(0);
    });

    it("runs one sync per repo at a time", async () => {
      h = makeHarness();
      h.gh.delayMs = 20;
      h.gh.add({ number: 1 });
      for (const id of ["p1", "p2"]) {
        h.project(id, `/repo/${id}`);
        h.agent(`a-${id}`, id, "2026-01-01T00:00:00Z");
      }
      await h.tick();
      const firstPass = h.gh.listCalls.filter((call) => call.path.includes("state=open"));
      expect(firstPass).toHaveLength(1);
      await h.tick();
      expect(h.issues("a-p1")).toHaveLength(1);
      expect(h.issues("a-p2")).toHaveLength(1);
    });
  });

  describe("through the gh CLI", () => {
    it("pages and sends conditional requests using response headers", async () => {
      h = makeHarness({ withLogin: false, cli: true });
      h.gh.pageSize = 2;
      for (let n = 1; n <= 5; n += 1) h.gh.add({ number: n });
      h.project("p1", "/repo/p1");
      h.agent("a1", "p1", "2026-01-01T00:00:00Z");
      expect((await syncNow(h, "p1")).status.kind).toBe("synced");
      expect(h.issues("a1")).toHaveLength(5);
      const api = () => h.runnerCalls.filter((call) => call[1] === "api");
      expect(api().filter((call) => call.join(" ").includes("state=open"))).toHaveLength(3);
      for (const call of api()) {
        expect(call).toContain("-i");
        expect(call.slice(call.indexOf("-X"), call.indexOf("-X") + 2)).toEqual(["-X", "GET"]);
      }
      h.advance(6 * MINUTE);
      await h.tick();
      h.advance(6 * MINUTE);
      await h.tick();
      expect(api().at(-1)).toContain("If-None-Match: " + h.gh.requests.at(-1)!.ifNoneMatch!);
      expect(h.gh.requests.at(-1)!.ifNoneMatch).not.toBeNull();
    });
  });
});
