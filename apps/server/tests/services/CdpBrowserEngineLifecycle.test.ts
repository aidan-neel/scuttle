import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { CdpBrowserEngine } from "../../src/services/browser/CdpBrowserEngine.ts";
import { reapOrphanedChromium } from "../../src/services/browser/chromiumProcess.ts";
import { CHROMIUM_TEST_TIMEOUT_MS } from "../support/chromium.ts";
import { removeDir } from "../support/removeDir.ts";

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return (
      process.platform !== "linux" ||
      !NodeFS.readFileSync(`/proc/${pid}/stat`, "utf8").includes(") Z ")
    );
  } catch {
    return false;
  }
};

const waitUntil = async (condition: () => boolean, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;

  while (!condition() && Date.now() < deadline) await Bun.sleep(25);

  return condition();
};

describe("CdpBrowserEngine lifecycle", () => {
  test(
    "stops Chromium and removes its profile on dispose, then refuses new pages",
    async () => {
      const engine = new CdpBrowserEngine();
      const page = await engine.newPage({ width: 200, height: 200 });
      const pid = engine.browserPid!;
      await page.close();

      await engine.dispose();

      expect(isAlive(pid)).toBe(false);
      expect(engine.browserPid).toBeNull();
      expect(engine.newPage()).rejects.toThrow("shut down");
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  test(
    "closes an idle browser once its last page closes and relaunches on demand",
    async () => {
      const engine = new CdpBrowserEngine([], { idleTimeoutMs: 50 });
      const page = await engine.newPage({ width: 200, height: 200 });
      const pid = engine.browserPid!;

      await page.close();

      expect(await waitUntil(() => !isAlive(pid))).toBe(true);
      expect(engine.browserPid).toBeNull();

      const next = await engine.newPage({ width: 200, height: 200 });
      expect(engine.browserPid).not.toBe(pid);
      await next.close();
      await engine.dispose();
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  test(
    "waits for a browser that is still starting before dispose returns",
    async () => {
      const before = new Set(
        NodeFS.readdirSync("/tmp").filter((name) => name.startsWith("scuttle-cdp-")),
      );
      const engine = new CdpBrowserEngine();
      const opening = [
        engine.newPage({ width: 200, height: 200 }),
        engine.newPage({ width: 200, height: 200 }),
      ];
      const settled = Promise.allSettled(opening);

      await engine.dispose();

      const leftover = NodeFS.readdirSync("/tmp").filter(
        (name) => name.startsWith(`scuttle-cdp-${process.pid}-`) && !before.has(name),
      );
      expect(leftover).toEqual([]);
      expect(engine.browserPid).toBeNull();
      expect((await settled).map((result) => result.status)).toEqual(["rejected", "rejected"]);
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  test.skipIf(process.platform !== "linux")(
    "reaps Chromium left running by a server that was killed",
    async () => {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-orphan-"));
      const script = NodePath.join(dir, "server.ts");
      const engineModule = NodePath.resolve(
        import.meta.dir,
        "../../src/services/browser/CdpBrowserEngine.ts",
      );
      NodeFS.writeFileSync(
        script,
        `import { CdpBrowserEngine } from ${JSON.stringify(engineModule)};
const engine = new CdpBrowserEngine();
await engine.newPage({ width: 200, height: 200 });
process.stdout.write(String(engine.browserPid) + "\\n");
setInterval(() => {}, 1000);`,
      );
      const child = Bun.spawn([process.execPath, script], { stdout: "pipe" });
      const browserPid = Number.parseInt(
        new TextDecoder().decode((await child.stdout.getReader().read()).value),
        10,
      );

      child.kill("SIGKILL");
      await child.exited;
      expect(isAlive(browserPid)).toBe(true);

      const result = reapOrphanedChromium();

      expect(result.killed).toBeGreaterThan(0);
      expect(await waitUntil(() => !isAlive(browserPid))).toBe(true);
      removeDir(dir);
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );
});
