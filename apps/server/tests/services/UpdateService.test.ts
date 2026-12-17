import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import {
  compareSemver,
  computeWebBuildId,
  detectBuiltInUpdatePlan,
} from "../../src/services/updateHelpers.ts";
import * as UpdateService from "../../src/services/UpdateService.ts";
import { handleUpdateApiRequest } from "../../src/updateRoutes.ts";

const tmpDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-updates-test-"));
  tmpDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("updateHelpers", () => {
  it("compares semver versions including v prefixes and prereleases", () => {
    expect(compareSemver("0.1.0", "0.2.0")).toBe(-1);
    expect(compareSemver("v1.2.3", "1.2.3")).toBe(0);
    expect(compareSemver("1.10.0", "1.2.9")).toBe(1);
    expect(compareSemver("0.1.0-dev", "0.1.0")).toBe(-1);
    expect(compareSemver("0.1.0-canary.1", "0.1.0-canary.2")).toBe(-1);
    expect(compareSemver("invalid", "1.0.0")).toBeNull();
  });

  it("detects built-in provider update plans by binary path", () => {
    const nativeClaude = detectBuiltInUpdatePlan("claude", "/home/user/.local/bin/claude");
    expect(nativeClaude.method).toBe("cli-self-update");
    expect(nativeClaude.command).toEqual(["/home/user/.local/bin/claude", "update"]);

    const grok = detectBuiltInUpdatePlan("cursor", "/bin/grok");
    expect(grok.command).toEqual(["/bin/grok", "update"]);

    const devin = detectBuiltInUpdatePlan("devin", "/bin/devin");
    expect(devin.command).toEqual(["/bin/devin", "update"]);
    expect(devin.versionUrl).toBe("https://static.devin.ai/cli/current/manifest.json");

    const vibe = detectBuiltInUpdatePlan("mistral-vibe", "/home/user/.local/bin/vibe");
    expect(vibe.method).toBe("uv");
    expect(vibe.canSelfUpdate).toBe(true);
    expect(vibe.command).toEqual(["uv", "tool", "upgrade", "mistral-vibe"]);
    expect(vibe.versionUrl).toBe("https://pypi.org/pypi/mistral-vibe/json");

    const bunCodex = detectBuiltInUpdatePlan("codex", "/home/user/.bun/bin/codex");
    expect(bunCodex.method).toBe("bun");
    expect(bunCodex.command).toEqual(["bun", "add", "-g", "@openai/codex@latest"]);

    const npmCopilot = detectBuiltInUpdatePlan(
      "copilot",
      "/usr/local/lib/node_modules/@github/copilot/bin/copilot",
    );
    expect(npmCopilot.method).toBe("npm");
    expect(npmCopilot.command).toEqual(["npm", "install", "-g", "@github/copilot@latest"]);

    const agy = detectBuiltInUpdatePlan("antigravity", "/home/user/.local/bin/agy");
    expect(agy.method).toBe("manual");
    expect(agy.canSelfUpdate).toBe(false);
  });
});

describe("UpdateService", () => {
  it("reports web reload-required when clientBuildId differs from disk build", async () => {
    const dir = makeTempDir();
    const webDist = NodePath.join(dir, "web-dist");
    NodeFS.mkdirSync(webDist, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(webDist, "index.html"), "<html>v2</html>");
    const realBuildId = computeWebBuildId(webDist);

    const cfgLayer = ServerConfig.layer({
      dbPath: ":memory:",
      dataDir: dir,
      webDistDir: webDist,
      version: "0.1.0",
    });
    const sqliteLayer = Sqlite.layer.pipe(Layer.provide(cfgLayer));
    const eventBusLayer = EventBus.layer;
    const providerLayer = ProviderService.layer.pipe(
      Layer.provide(cfgLayer),
      Layer.provide(sqliteLayer),
      Layer.provide(eventBusLayer),
    );
    const updateLayer = UpdateService.makeLayer({
      repoRoot: dir,
      fetchFn: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("api.github.com")) {
          return new Response(
            JSON.stringify({
              tag_name: "v0.2.0",
              html_url: "https://github.com/aidan-neel/scuttle/releases/tag/v0.2.0",
              body: "Release notes",
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ version: "9.9.9" }), { status: 200 });
      }) as unknown as typeof fetch,
    }).pipe(Layer.provide(cfgLayer), Layer.provide(providerLayer), Layer.provide(eventBusLayer));

    const layer = Layer.mergeAll(cfgLayer, sqliteLayer, eventBusLayer, providerLayer, updateLayer);

    const overview = await Effect.runPromise(
      Effect.gen(function* () {
        const updates = yield* UpdateService.UpdateService;
        return yield* updates.getOverview({ clientBuildId: "stale-build-0" });
      }).pipe(Effect.provide(layer)),
    );

    expect(overview.web.status).toBe("reload-required");
    expect(overview.web.latestBuildId).toBe(realBuildId);
    expect(overview.desktop.status).toBe("available");
    expect(overview.desktop.latestVersion).toBe("0.2.0");
  });

  it("updates a built-in provider individually using its detected command", async () => {
    const dir = makeTempDir();
    const fakeClaude = NodePath.join(dir, process.platform === "win32" ? "claude.cmd" : "claude");
    let currentCliVersion = "2.1.100";
    const writeFakeCli = () => {
      if (process.platform === "win32") {
        NodeFS.writeFileSync(fakeClaude, `@echo claude ${currentCliVersion}\r\n`);
        return;
      }
      NodeFS.writeFileSync(fakeClaude, `#!/bin/sh\necho "claude ${currentCliVersion}"\n`, {
        mode: 0o755,
      });
    };
    writeFakeCli();

    const ranCommands: Array<readonly string[]> = [];
    const cfgLayer = ServerConfig.layer({
      dbPath: ":memory:",
      dataDir: dir,
      version: "0.1.0",
    });
    const sqliteLayer = Sqlite.layer.pipe(Layer.provide(cfgLayer));
    const eventBusLayer = EventBus.layer;
    const providerLayer = ProviderService.layer.pipe(
      Layer.provide(cfgLayer),
      Layer.provide(sqliteLayer),
      Layer.provide(eventBusLayer),
    );
    const updateLayer = UpdateService.makeLayer({
      repoRoot: dir,
      fetchFn: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("@anthropic-ai/claude-code")) {
          return new Response(JSON.stringify({ version: "2.1.332" }), { status: 200 });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch,
      runner: async (cmd) => {
        ranCommands.push(cmd);
        currentCliVersion = "2.1.332";
        writeFakeCli();
        return { ok: true, exitCode: 0, stdout: "Updated claude", stderr: "" };
      },
    }).pipe(Layer.provide(cfgLayer), Layer.provide(providerLayer), Layer.provide(eventBusLayer));

    const layer = Layer.mergeAll(cfgLayer, sqliteLayer, eventBusLayer, providerLayer, updateLayer);

    await Effect.runPromise(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        const updates = yield* UpdateService.UpdateService;
        const claudeId = ProviderId.make("claude");

        yield* providers.updateConfig(claudeId, { binaryPath: fakeClaude });
        const before = yield* updates.checkProvider(claudeId, { refresh: true });
        expect(before.status).toBe("available");
        expect(before.currentVersion).toBe("2.1.100");
        expect(before.latestVersion).toBe("2.1.332");
        expect(before.canSelfUpdate).toBe(true);

        const missing = yield* handleUpdateApiRequest(
          new Request("http://localhost/api/updates/providers/nonexistent/check", {
            method: "POST",
          }),
          new URL("http://localhost/api/updates/providers/nonexistent/check"),
        );
        expect(missing?.status).toBe(404);

        const applied = yield* updates.updateProvider(claudeId);
        expect(applied.ok).toBe(true);
        expect(applied.providerStatus?.status).toBe("up-to-date");
        expect(applied.providerStatus?.currentVersion).toBe("2.1.332");
        expect(applied.previousVersion).toBe("2.1.100");
        expect(applied.newVersion).toBe("2.1.332");
        expect(ranCommands).toEqual([[fakeClaude, "update"]]);
      }).pipe(Effect.provide(layer)),
    );
  });
});
