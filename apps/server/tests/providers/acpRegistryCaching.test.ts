import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  AcpRegistryError,
  clearRegistryCache,
  fetchRegistry,
  parseRegistryJson,
  type RegistryFetchFn,
} from "../../src/providers/acpRegistry.ts";

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const makeRegistryJson = (version: string): string =>
  JSON.stringify({
    version,
    agents: [
      {
        id: "demo-agent",
        name: `Demo ${version}`,
        version,
        description: "Test ACP agent",
        distribution: { npx: { package: `@example/demo-acp@${version}` } },
      },
    ],
  });

afterEach(() => {
  clearRegistryCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("acpRegistry fetch coalescing and ordering", () => {
  it("coalesces concurrent calls, indexes agentsById, and retries after shared failure", async () => {
    const dataDir = makeTempDir("scuttle-reg-coalesce-");
    const first = Promise.withResolvers<Response>();
    let calls = 0;
    const controlledFetch: RegistryFetchFn = () => {
      calls += 1;
      if (calls === 1) return first.promise;
      return Promise.resolve(new Response(makeRegistryJson("2.0.0"), { status: 200 }));
    };

    const failA = fetchRegistry({ dataDir, fetchFn: controlledFetch, nowMs: 1_000 }).catch(
      (error: unknown) => error,
    );
    const failB = fetchRegistry({ dataDir, fetchFn: controlledFetch, nowMs: 1_000 }).catch(
      (error: unknown) => error,
    );
    first.reject(new Error("offline"));
    expect(await failA).toBeInstanceOf(AcpRegistryError);
    expect(await failB).toBeInstanceOf(AcpRegistryError);
    expect(calls).toBe(1);

    const recovered = await fetchRegistry({ dataDir, fetchFn: controlledFetch, nowMs: 1_000 });
    expect(calls).toBe(2);
    expect(recovered.agentsById.get("demo-agent")?.name).toBe("Demo 2.0.0");
  });

  it.each([true, false])(
    "never lets a slower normal fetch overwrite a newer forced refresh (forcedFinishesFirst=%s)",
    async (forcedFinishesFirst) => {
      const dataDir = makeTempDir("scuttle-reg-order-");
      const slowOld = Promise.withResolvers<Response>();
      const forcedNew = Promise.withResolvers<Response>();
      let calls = 0;
      const orderedFetch: RegistryFetchFn = () => {
        calls += 1;
        return calls === 1 ? slowOld.promise : forcedNew.promise;
      };

      const oldPromise = fetchRegistry({ dataDir, fetchFn: orderedFetch, nowMs: 1_000 });
      const newPromise = fetchRegistry({
        dataDir,
        fetchFn: orderedFetch,
        forceRefresh: true,
        nowMs: 2_000,
      });
      const joinedNew = fetchRegistry({ dataDir, fetchFn: orderedFetch, nowMs: 2_000 });
      expect(calls).toBe(2);

      if (forcedFinishesFirst) {
        forcedNew.resolve(new Response(makeRegistryJson("3.0.0"), { status: 200 }));
        expect((await newPromise).version).toBe("3.0.0");
        slowOld.resolve(new Response(makeRegistryJson("1.0.0"), { status: 200 }));
        await oldPromise;
      } else {
        slowOld.resolve(new Response(makeRegistryJson("1.0.0"), { status: 200 }));
        await oldPromise;
        forcedNew.resolve(new Response(makeRegistryJson("3.0.0"), { status: 200 }));
        expect((await newPromise).version).toBe("3.0.0");
      }

      expect((await joinedNew).version).toBe("3.0.0");
      const nextRead = await fetchRegistry({ dataDir, fetchFn: orderedFetch, nowMs: 3_000 });
      expect(nextRead.version).toBe("3.0.0");
      expect(calls).toBe(2);

      const diskText = NodeFS.readFileSync(
        NodePath.join(dataDir, "cache", "acp-registry", "registry.json"),
        "utf8",
      );
      expect(parseRegistryJson(diskText).version).toBe("3.0.0");
    },
  );

  it("keeps forced refresh strict on error while a joined normal caller falls back to disk", async () => {
    const dataDir = makeTempDir("scuttle-reg-strict-");
    const seedFetch: RegistryFetchFn = () =>
      Promise.resolve(new Response(makeRegistryJson("1.0.0"), { status: 200 }));
    await fetchRegistry({ dataDir, fetchFn: seedFetch, nowMs: 1_000 });

    const failing = Promise.withResolvers<Response>();
    const failFetch: RegistryFetchFn = () => failing.promise;
    const forced = fetchRegistry({
      dataDir,
      fetchFn: failFetch,
      forceRefresh: true,
      nowMs: 10_000_000,
    }).catch((error: unknown) => error);
    const joinedNormal = fetchRegistry({
      dataDir,
      fetchFn: failFetch,
      nowMs: 10_000_000,
    });

    failing.reject(new Error("upstream down"));

    expect(await forced).toBeInstanceOf(AcpRegistryError);
    expect((await joinedNormal).version).toBe("1.0.0");
  });

  it("ignores in-flight completions after clearRegistryCache", async () => {
    const dataDir = makeTempDir("scuttle-reg-clear-");
    const pending = Promise.withResolvers<Response>();
    let calls = 0;
    const controlledFetch: RegistryFetchFn = () => {
      calls += 1;
      if (calls === 1) return pending.promise;
      return Promise.resolve(new Response(makeRegistryJson("2.0.0"), { status: 200 }));
    };

    const stale = fetchRegistry({ dataDir, fetchFn: controlledFetch, nowMs: 1_000 });
    clearRegistryCache();
    pending.resolve(new Response(makeRegistryJson("1.0.0"), { status: 200 }));
    await stale;

    const fresh = await fetchRegistry({ dataDir, fetchFn: controlledFetch, nowMs: 1_000 });
    expect(calls).toBe(2);
    expect(fresh.version).toBe("2.0.0");
  });
});
