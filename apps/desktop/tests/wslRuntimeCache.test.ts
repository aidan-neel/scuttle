import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { buildWslServerLaunchScript } from "../src/bun/wslBackend.ts";
import { computeRuntimeCacheKey, runtimeCacheKeyInputs } from "../src/bun/wslRuntimeCache.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const makeFixture = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-wsl-cache-"));
  tempDirs.push(root);
  const app = NodePath.join(root, "mnt-c/app");
  const shims = NodePath.join(root, "shims");
  const home = NodePath.join(root, "home");
  const files: Record<string, string> = {
    "wsl-server/server.mjs": "server-v1",
    "wsl-server/stdioBridge.mjs": "bridge",
    "views/mainview/index.html": "<html>v1</html>",
    "views/mainview/assets/app.js": "app",
    "astack/skills/go/SKILL.md": "skill",
  };

  for (const [path, body] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(app, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(app, path), body);
  }

  NodeFS.mkdirSync(shims, { recursive: true });
  NodeFS.mkdirSync(home, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(shims, "wslpath"),
    '#!/bin/sh\n[ "$1" = "-u" ] && shift\necho "$1"\n',
    {
      mode: 0o755,
    },
  );
  NodeFS.writeFileSync(
    NodePath.join(shims, "bun"),
    '#!/bin/sh\necho "$1|$SCUTTLE_WEB_DIST_DIR|$SCUTTLE_ASTACK_DIR"\ncat "$1"\n',
    { mode: 0o755 },
  );

  return { app, shims, home, cacheRoot: NodePath.join(home, ".cache/scuttle/runtime/scuttle") };
};

const launch = (fixture: ReturnType<typeof makeFixture>, runtimeCacheKey?: string) => {
  const script = buildWslServerLaunchScript({
    serverScriptWin: NodePath.join(fixture.app, "wsl-server/server.mjs"),
    webDistWin: NodePath.join(fixture.app, "views/mainview"),
    skillsRootWin: NodePath.join(fixture.app, "astack"),
    channel: "stable",
    preferredPort: 0,
    ...(runtimeCacheKey === undefined ? {} : { runtimeCacheKey }),
  });
  const result = Bun.spawnSync(["bash", "-c", script], {
    env: { PATH: `${fixture.shims}:/usr/bin:/bin`, HOME: fixture.home },
  });
  const [pidLine = "", paths = "", served = ""] = result.stdout.toString().trim().split("\n");
  const [serverScript, webDist, astack] = paths.split("|");

  expect(pidLine).toMatch(/^SCUTTLE_SERVER_PID \d+$/);
  return { exitCode: result.exitCode, serverScript, webDist, astack, served };
};

describe("WSL runtime cache", () => {
  it("copies the bundle into the distro once and serves every later launch from there", () => {
    const fixture = makeFixture();
    const cacheDir = NodePath.join(fixture.cacheRoot, "build1");

    const first = launch(fixture, "build1");
    NodeFS.writeFileSync(NodePath.join(fixture.app, "wsl-server/server.mjs"), "server-changed");
    const second = launch(fixture, "build1");

    expect(first).toEqual({
      exitCode: 0,
      serverScript: NodePath.join(cacheDir, "wsl-server/server.mjs"),
      webDist: NodePath.join(cacheDir, "mainview"),
      astack: NodePath.join(cacheDir, "astack"),
      served: "server-v1",
    });
    expect(second.served).toBe("server-v1");
    expect(NodeFS.readFileSync(NodePath.join(cacheDir, "mainview/assets/app.js"), "utf8")).toBe(
      "app",
    );
    expect(NodeFS.existsSync(NodePath.join(cacheDir, "wsl-server/stdioBridge.mjs"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(cacheDir, "astack/skills/go/SKILL.md"))).toBe(true);
  });

  it("replaces the cache for a new build and prunes the old one", () => {
    const fixture = makeFixture();

    launch(fixture, "build1");
    NodeFS.writeFileSync(NodePath.join(fixture.app, "wsl-server/server.mjs"), "server-v2");
    const next = launch(fixture, "build2");

    expect(next.served).toBe("server-v2");
    expect(NodeFS.readdirSync(fixture.cacheRoot)).toEqual(["build2"]);
  });

  it("keeps an older build that a running backend still uses", () => {
    const fixture = makeFixture();

    launch(fixture, "build1");
    NodeFS.writeFileSync(NodePath.join(fixture.cacheRoot, `build1/.owners/${process.pid}`), "");
    const next = launch(fixture, "build2");

    expect(next.exitCode).toBe(0);
    expect(NodeFS.readdirSync(fixture.cacheRoot).sort()).toEqual(["build1", "build2"]);
  });

  it("still launches when an old cache entry cannot be removed", () => {
    const fixture = makeFixture();
    const locked = NodePath.join(fixture.cacheRoot, "old/locked");
    NodeFS.mkdirSync(locked, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(locked, "file"), "");
    NodeFS.chmodSync(locked, 0o500);

    try {
      const next = launch(fixture, "build1");

      expect(next.exitCode).toBe(0);
      expect(next.served).toBe("server-v1");
    } finally {
      NodeFS.chmodSync(locked, 0o700);
    }
  });

  it("falls back to the Windows paths when the copy fails or caching is off", () => {
    const fixture = makeFixture();
    NodeFS.rmSync(NodePath.join(fixture.app, "astack"), { recursive: true });

    const failed = launch(fixture, "build1");
    const uncached = launch(fixture);

    expect(failed.serverScript).toBe(NodePath.join(fixture.app, "wsl-server/server.mjs"));
    expect(failed.webDist).toBe(NodePath.join(fixture.app, "views/mainview"));
    expect(failed.served).toBe("server-v1");
    expect(NodeFS.readdirSync(fixture.cacheRoot)).toEqual([]);
    expect(uncached.serverScript).toBe(NodePath.join(fixture.app, "wsl-server/server.mjs"));
  });

  it("keys the cache on the bundle's size and modification time", () => {
    const fixture = makeFixture();
    const inputs = runtimeCacheKeyInputs({
      serverScriptWin: NodePath.join(fixture.app, "wsl-server/server.mjs"),
      webDistWin: NodePath.join(fixture.app, "views/mainview"),
      skillsRootWin: NodePath.join(fixture.app, "astack"),
    });
    const before = computeRuntimeCacheKey(inputs);

    NodeFS.utimesSync(inputs[0]!, new Date(), new Date(Date.now() + 5_000));

    expect(before).toMatch(/^[0-9a-f]{16}$/);
    expect(computeRuntimeCacheKey(inputs)).not.toBe(before);
    expect(computeRuntimeCacheKey([NodePath.join(fixture.app, "missing")])).toBeUndefined();
    expect(
      runtimeCacheKeyInputs({
        serverScriptWin: "C:\\App\\wsl-server\\server.mjs",
        webDistWin: "C:\\App\\views\\mainview",
      }),
    ).toEqual([
      "C:\\App\\wsl-server\\server.mjs",
      "C:\\App\\wsl-server\\stdioBridge.mjs",
      "C:\\App\\views\\mainview\\index.html",
    ]);
  });
});
