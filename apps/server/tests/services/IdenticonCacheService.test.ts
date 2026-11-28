import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as IdenticonCacheService from "../../src/services/IdenticonCacheService.ts";

const VALID_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#38bdf8"/></svg>';

describe("IdenticonCacheService", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  const makeTempDataDir = () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-identicon-cache-"));
    tempDirs.push(dir);
    return dir;
  };

  it("caches DiceBear SVGs in memory and across restarts on disk", async () => {
    const dataDir = makeTempDataDir();
    let fetchCount = 0;
    const requestedUrls: string[] = [];
    const fetchFn = async (input: string) => {
      fetchCount += 1;
      requestedUrls.push(input);
      return new Response(VALID_SVG, {
        status: 200,
        headers: { "Content-Type": "image/svg+xml; charset=utf-8" },
      });
    };

    const configLayer = ServerConfig.layer({ dataDir });
    const firstLayer = IdenticonCacheService.makeLayer({ fetchFn }).pipe(
      Layer.provide(configLayer),
    );

    const [first, second] = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* IdenticonCacheService.IdenticonCacheService;
        const a = yield* svc.getSvg("bottts-neutral", "scuttle");
        const b = yield* svc.getSvg("bottts-neutral", "scuttle");
        return [a, b] as const;
      }).pipe(Effect.provide(firstLayer)),
    );

    expect(first).toEqual({ svg: VALID_SVG, cached: true });
    expect(second).toEqual({ svg: VALID_SVG, cached: true });
    expect(fetchCount).toBe(1);
    expect(requestedUrls[0]).toBe("https://api.dicebear.com/10.x/bottts-neutral/svg?seed=scuttle");

    // A brand-new service instance pointing at the same dataDir hits disk with zero upstream fetches.
    const secondLayer = IdenticonCacheService.makeLayer({
      fetchFn: async () => {
        throw new Error("should not fetch upstream on warm disk cache");
      },
    }).pipe(Layer.provide(configLayer));

    const fromDisk = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* IdenticonCacheService.IdenticonCacheService;
        return yield* svc.getSvg("bottts-neutral", "scuttle");
      }).pipe(Effect.provide(secondLayer)),
    );

    expect(fromDisk).toEqual({ svg: VALID_SVG, cached: true });
  });

  it("deduplicates concurrent in-flight requests for the same style and seed", async () => {
    const dataDir = makeTempDataDir();
    let fetchCount = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchFn = async () => {
      fetchCount += 1;
      await gate;
      return new Response(VALID_SVG, {
        status: 200,
        headers: { "Content-Type": "image/svg+xml" },
      });
    };

    const layer = IdenticonCacheService.makeLayer({ fetchFn }).pipe(
      Layer.provide(ServerConfig.layer({ dataDir })),
    );

    const pending = Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* IdenticonCacheService.IdenticonCacheService;
        return yield* Effect.all(
          [
            svc.getSvg("identicon", "concurrent-seed"),
            svc.getSvg("identicon", "concurrent-seed"),
            svc.getSvg("identicon", "concurrent-seed"),
          ],
          { concurrency: "unbounded" },
        );
      }).pipe(Effect.provide(layer)),
    );

    release();
    const results = await pending;
    expect(fetchCount).toBe(1);
    expect(results).toEqual([
      { svg: VALID_SVG, cached: true },
      { svg: VALID_SVG, cached: true },
      { svg: VALID_SVG, cached: true },
    ]);
  });

  it("returns local fallback without persisting on upstream errors or unsafe SVG payloads", async () => {
    const dataDir = makeTempDataDir();
    const responses = [
      new Response("<svg><script>alert(1)</script></svg>", {
        status: 200,
        headers: { "Content-Type": "image/svg+xml" },
      }),
      new Response("upstream unavailable", { status: 503 }),
      new Response(VALID_SVG, {
        status: 200,
        headers: { "Content-Type": "image/svg+xml" },
      }),
    ];
    let index = 0;
    const fetchFn = async () => responses[index++] ?? new Response("err", { status: 500 });

    const layer = IdenticonCacheService.makeLayer({ fetchFn }).pipe(
      Layer.provide(ServerConfig.layer({ dataDir })),
    );

    const [unsafeResult, errResult, recoveredResult] = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* IdenticonCacheService.IdenticonCacheService;
        const a = yield* svc.getSvg("shapes", "alpha");
        const b = yield* svc.getSvg("shapes", "alpha");
        const c = yield* svc.getSvg("shapes", "alpha");
        return [a, b, c] as const;
      }).pipe(Effect.provide(layer)),
    );

    expect(unsafeResult.cached).toBe(false);
    expect(unsafeResult.svg).toStartWith("<svg ");
    expect(unsafeResult.svg).not.toContain("<script");
    expect(errResult.cached).toBe(false);
    expect(recoveredResult).toEqual({ svg: VALID_SVG, cached: true });
  });
});
