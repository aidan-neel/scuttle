import { afterEach, describe, expect, it } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as GithubIssueSyncService from "../../src/services/GithubIssueSyncService.ts";
import {
  type Harness,
  makeHarness,
  MINUTE,
  setEnabled,
  START_MS,
  syncNow,
  syncRows,
} from "../support/githubSyncHarness.ts";

describe("GitHub issue sync limits", () => {
  let h: Harness;
  afterEach(async () => {
    await h.dispose();
  });

  const seed = (count: number, options: Parameters<typeof makeHarness>[0] = {}) => {
    h = makeHarness(options);
    for (let n = 1; n <= count; n += 1) h.gh.add({ number: n });
    h.project("p1", "/repo/p1");
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
  };

  const secondProject = () => {
    h.project("p2", "/repo/p2");
    h.agent("a2", "p2", "2026-01-01T00:00:00Z");
  };

  describe("large repositories", () => {
    for (const cli of [false, true]) {
      it(`follows GitHub's cursor when page numbers are refused, over ${cli ? "gh" : "http"}`, async () => {
        seed(7, { cli });
        h.gh.pageSize = 2;
        h.gh.maxOffsetPage = 1;
        expect((await syncNow(h, "p1")).status.kind).toBe("synced");
        expect(h.issues("a1")).toHaveLength(7);

        for (let n = 1; n <= 7; n += 1) {
          h.gh.update(n, { title: `Changed ${n}` }, "2026-06-01T12:05:00Z");
        }
        h.advance(10 * MINUTE);
        await h.tick();
        expect((await h.status("p1")).status.kind).toBe("synced");
        expect(h.issues("a1").every((issue) => issue.title.startsWith("Changed"))).toBe(true);
      });
    }
  });

  describe("rate limits", () => {
    it("still reports importing when a low quota pauses the first import", async () => {
      seed(5);
      h.gh.pageSize = 2;
      h.gh.remaining = 4;
      h.gh.resetEpoch = (START_MS + 20 * MINUTE) / 1000;
      expect((await syncNow(h, "p1")).status).toMatchObject({ kind: "importing", imported: 2 });
      h.gh.remaining = 4_000;
      h.advance(21 * MINUTE);
      await h.tick();
      expect((await h.status("p1")).status.kind).toBe("synced");
      expect(h.issues("a1")).toHaveLength(5);
    });

    it("holds every project on the host until Retry-After passes, Sync now included", async () => {
      seed(2);
      secondProject();
      h.gh.scripted.push({ match: /issues\?/, status: 429, headers: { "retry-after": "600" } });
      await syncNow(h, "p1");
      const before = h.gh.requests.length;
      h.advance(MINUTE);
      const held = await syncNow(h, "p2");
      await syncNow(h, "p1");
      await h.tick(3);
      expect(h.gh.requests).toHaveLength(before);
      expect(held.status).toMatchObject({ kind: "error", code: "rate-limited" });
      h.advance(11 * MINUTE);
      await h.tick(3);
      expect((await h.status("p1")).status.kind).toBe("synced");
      expect((await h.status("p2")).status.kind).toBe("synced");
    });

    it("holds the other projects when one spends the quota", async () => {
      seed(2);
      secondProject();
      h.gh.remaining = 4;
      h.gh.resetEpoch = (START_MS + 20 * MINUTE) / 1000;
      await syncNow(h, "p1");
      const before = h.gh.requests.length;
      await syncNow(h, "p2");
      expect(h.gh.requests).toHaveLength(before);
    });

    it("honors Retry-After on a server error", async () => {
      seed(1);
      h.gh.scripted.push({ match: /issues\?/, status: 503, headers: { "retry-after": "600" } });
      const { status } = await syncNow(h, "p1");
      if (status.kind !== "error" || status.retryAt === undefined) throw new Error(status.kind);
      expect(Date.parse(status.retryAt)).toBeGreaterThanOrEqual(START_MS + 10 * MINUTE);
    });
  });

  describe("stopping a running sync", () => {
    it("stops asking GitHub as soon as sync is turned off, and resumes when on", async () => {
      seed(6);
      h.gh.pageSize = 1;
      h.gh.onRequest = async (path) => {
        if (/[?&]page=2(&|$)/.test(path)) await setEnabled(h, "p1", false);
      };
      const result = await syncNow(h, "p1");
      expect(result).toMatchObject({ enabled: false, status: { kind: "off" } });
      expect(h.issues("a1")).toHaveLength(2);
      h.gh.onRequest = null;
      await setEnabled(h, "p1", true);
      h.advance(MINUTE);
      await h.tick();
      expect(h.issues("a1")).toHaveLength(6);
    });

    it("releases the repo when a running sync is interrupted", async () => {
      seed(2);
      h.gh.delayMs = 200;
      await h.run(
        Effect.gen(function* () {
          const service = yield* GithubIssueSyncService.GithubIssueSyncService;
          yield* service
            .syncNow(ProjectId.make("p1"))
            .pipe(Effect.timeout("20 millis"), Effect.ignore);
        }),
      );
      h.gh.delayMs = 0;
      h.advance(MINUTE);
      await syncNow(h, "p1");
      expect(h.issues("a1")).toHaveLength(2);
    });
  });

  describe("renamed repositories and duplicates", () => {
    it("closes an issue in a renamed repository instead of calling it transferred", async () => {
      seed(3);
      await syncNow(h, "p1");
      h.gh.renamedTo = "acme/gadgets";
      h.gh.update(2, { state: "closed", stateReason: "completed" }, "2026-02-01T00:00:00Z");
      h.advance(10 * MINUTE);
      await syncNow(h, "p1");
      const closed = h.issues("a1").find((issue) => issue.github?.number === 2)!;
      expect(closed.github?.gone).toBeUndefined();
      expect(closed.state).toBe("done");
      expect(syncRows(h, "SELECT id FROM github_issue_links WHERE gone_at IS NOT NULL")).toEqual(
        [],
      );
    });

    it("cancels an issue closed as a duplicate", async () => {
      seed(1);
      await syncNow(h, "p1");
      h.gh.update(1, { state: "closed", stateReason: "duplicate" }, "2026-06-01T12:05:00Z");
      h.advance(10 * MINUTE);
      await h.tick();
      expect(h.issues("a1")[0]?.state).toBe("canceled");
    });
  });
});
