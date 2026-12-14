import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import {
  cliAssetName,
  findCliReleaseAssets,
  installCliBinary,
  isAutoUpdateEnabled,
  isDevVersion,
  parseSha256Sums,
} from "../../src/services/cliBinaryUpdate.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as UpdateService from "../../src/services/UpdateService.ts";

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

const makeTempDir = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-cli-upd-"));

const releaseResponse = (tag: string, assets: ReadonlyArray<{ name: string; url: string }>) =>
  new Response(
    JSON.stringify({
      tag_name: tag,
      html_url: `https://github.com/aidan-neel/scuttle/releases/tag/${tag}`,
      body: `Release ${tag}`,
      published_at: "2026-12-14T00:00:00.000Z",
      assets: assets.map((asset) => ({ name: asset.name, browser_download_url: asset.url })),
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

describe("cliBinaryUpdate helpers", () => {
  it("maps supported platform/arch pairs to release asset names", () => {
    expect(cliAssetName("darwin", "arm64")).toBe("scuttle-darwin-arm64");
    expect(cliAssetName("darwin", "x64")).toBe("scuttle-darwin-x64");
    expect(cliAssetName("linux", "arm64")).toBe("scuttle-linux-arm64");
    expect(cliAssetName("linux", "x64")).toBe("scuttle-linux-x64");
    expect(cliAssetName("win32", "x64")).toBe("scuttle-cli-windows-x64.exe");
    expect(cliAssetName("freebsd", "x64")).toBeNull();
  });

  it("parses standard SHA256SUMS files and matches release assets", () => {
    const hash = "a".repeat(64);
    const sums = parseSha256Sums(
      `${hash}  scuttle-linux-x64\n${"b".repeat(64)} *scuttle-darwin-arm64\n`,
    );

    expect(sums.get("scuttle-linux-x64")).toBe(hash);
    expect(sums.get("scuttle-darwin-arm64")).toBe("b".repeat(64));

    const found = findCliReleaseAssets(
      {
        version: "0.8.0",
        tagName: "v0.8.0",
        releaseUrl: "https://github.com/aidan-neel/scuttle/releases/tag/v0.8.0",
        assets: [
          { name: "scuttle-linux-x64", url: "https://example.test/scuttle-linux-x64" },
          { name: "SHA256SUMS", url: "https://example.test/SHA256SUMS" },
        ],
      },
      "linux",
      "x64",
    );

    expect(found).toEqual({
      assetName: "scuttle-linux-x64",
      assetUrl: "https://example.test/scuttle-linux-x64",
      sha256SumsUrl: "https://example.test/SHA256SUMS",
    });
    expect(
      findCliReleaseAssets(
        {
          version: "0.8.0",
          tagName: "v0.8.0",
          releaseUrl: "https://github.com/aidan-neel/scuttle/releases/tag/v0.8.0",
          assets: [{ name: "scuttle-linux-x64", url: "https://example.test/scuttle-linux-x64" }],
        },
        "linux",
        "x64",
      ),
    ).toBeNull();
  });

  it("parses auto-update env opt-outs and dev version strings", () => {
    expect(isAutoUpdateEnabled({})).toBe(true);
    expect(isAutoUpdateEnabled({ SCUTTLE_AUTO_UPDATE: "1" })).toBe(true);
    expect(isAutoUpdateEnabled({ SCUTTLE_AUTO_UPDATE: "off" })).toBe(false);
    expect(isAutoUpdateEnabled({ SCUTTLE_AUTO_UPDATE: "false" })).toBe(false);
    expect(isAutoUpdateEnabled({ SCUTTLE_AUTO_UPDATE: "0" })).toBe(false);
    expect(isDevVersion("0.0.0-dev")).toBe(true);
    expect(isDevVersion("0.7.0-dev")).toBe(true);
    expect(isDevVersion("0.7.0")).toBe(false);
  });
});

describe("installCliBinary", () => {
  it("verifies SHA-256 and atomically replaces the target binary", async () => {
    const dir = makeTempDir();
    try {
      const binaryPath = NodePath.join(dir, "scuttle");
      NodeFS.writeFileSync(binaryPath, "old-binary");
      const nextBytes = new TextEncoder().encode("new-binary-v0.8.0");
      const sums = `${sha256(nextBytes)}  scuttle-linux-x64\n`;

      const fetchFn = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/SHA256SUMS")) return new Response(sums, { status: 200 });
        if (url.endsWith("/scuttle-linux-x64")) return new Response(nextBytes, { status: 200 });

        return new Response(null, { status: 404 });
      }) as typeof fetch;

      const result = await installCliBinary({
        binaryPath,
        assetName: "scuttle-linux-x64",
        assetUrl: "https://example.test/scuttle-linux-x64",
        sha256SumsUrl: "https://example.test/SHA256SUMS",
        version: "0.8.0",
        fetchFn,
        platform: "linux",
      });

      expect(result.version).toBe("0.8.0");
      expect(NodeFS.readFileSync(binaryPath, "utf8")).toBe("new-binary-v0.8.0");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to overwrite the binary when SHA-256 does not match", async () => {
    const dir = makeTempDir();
    try {
      const binaryPath = NodePath.join(dir, "scuttle");
      NodeFS.writeFileSync(binaryPath, "old-binary");
      const sums = `${"0".repeat(64)}  scuttle-linux-x64\n`;

      const fetchFn = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/SHA256SUMS")) return new Response(sums, { status: 200 });

        return new Response("tampered-binary", { status: 200 });
      }) as typeof fetch;

      await expect(
        installCliBinary({
          binaryPath,
          assetName: "scuttle-linux-x64",
          assetUrl: "https://example.test/scuttle-linux-x64",
          sha256SumsUrl: "https://example.test/SHA256SUMS",
          version: "0.8.0",
          fetchFn,
          platform: "linux",
        }),
      ).rejects.toThrow(/Checksum mismatch/);

      expect(NodeFS.readFileSync(binaryPath, "utf8")).toBe("old-binary");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("UpdateService CLI binary self-update and auto-update", () => {
  const makeTestLayer = (version: string, updateOptions: UpdateService.UpdateServiceOptions) => {
    const configLayer = ServerConfig.layer({ dbPath: ":memory:", version });
    const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
    const eventBusLayer = EventBus.layer;
    const providerLayer = ProviderService.layer.pipe(
      Layer.provide(configLayer),
      Layer.provide(sqliteLayer),
      Layer.provide(eventBusLayer),
    );

    return UpdateService.makeLayer(updateOptions).pipe(
      Layer.provide(configLayer),
      Layer.provide(providerLayer),
      Layer.provide(eventBusLayer),
    );
  };

  it("marks standalone CLI release as self-updatable, installs it, and notifies onBinaryUpdated", async () => {
    const dir = makeTempDir();
    const binaryPath = NodePath.join(dir, "scuttle");
    NodeFS.writeFileSync(binaryPath, "old-v0.7.0");
    const nextBytes = new TextEncoder().encode("new-v0.8.0");
    const sums = `${sha256(nextBytes)}  scuttle-darwin-arm64\n`;
    const updatedVersions: string[] = [];

    const fetchFn = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/releases/latest")) {
        return releaseResponse("v0.8.0", [
          { name: "scuttle-darwin-arm64", url: "https://example.test/scuttle-darwin-arm64" },
          { name: "SHA256SUMS", url: "https://example.test/SHA256SUMS" },
        ]);
      }
      if (url.endsWith("/SHA256SUMS")) return new Response(sums, { status: 200 });
      if (url.endsWith("/scuttle-darwin-arm64")) return new Response(nextBytes, { status: 200 });

      return new Response(null, { status: 404 });
    }) as typeof fetch;

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const updates = yield* UpdateService.UpdateService;
            const before = yield* updates.getOverview({ refresh: true });

            expect(before.web.status).toBe("available");
            expect(before.web.canSelfUpdate).toBe(true);

            const reportBefore = yield* updates.report();
            expect(reportBefore.items.find((item) => item.id === "scuttle")?.state).toBe(
              "available",
            );

            const applied = yield* updates.applyWebUpdate();
            expect(applied.ok).toBe(true);
            expect(applied.newVersion).toBe("0.8.0");
            expect(updatedVersions).toEqual(["0.8.0"]);
            expect(NodeFS.readFileSync(binaryPath, "utf8")).toBe("new-v0.8.0");

            const after = yield* updates.getOverview({ refresh: false });
            expect(after.web.status).toBe("reload-required");
            expect(after.web.canSelfUpdate).toBe(false);
          }).pipe(
            Effect.provide(
              makeTestLayer("0.7.0", {
                repoRoot: dir,
                fetchFn,
                cliBinaryPath: binaryPath,
                platform: "darwin",
                arch: "arm64",
                onBinaryUpdated: (version) => updatedVersions.push(version),
              }),
            ),
          ),
        ),
      );
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("auto-updates in the background only once idle", async () => {
    const dir = makeTempDir();
    const binaryPath = NodePath.join(dir, "scuttle");
    NodeFS.writeFileSync(binaryPath, "old-v0.7.0");
    const nextBytes = new TextEncoder().encode("auto-v0.8.0");
    const sums = `${sha256(nextBytes)}  scuttle-linux-x64\n`;
    const updatedVersions: string[] = [];
    let busy = true;

    const fetchFn = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/releases/latest")) {
        return releaseResponse("v0.8.0", [
          { name: "scuttle-linux-x64", url: "https://example.test/scuttle-linux-x64" },
          { name: "SHA256SUMS", url: "https://example.test/SHA256SUMS" },
        ]);
      }
      if (url.endsWith("/SHA256SUMS")) return new Response(sums, { status: 200 });
      if (url.endsWith("/scuttle-linux-x64")) return new Response(nextBytes, { status: 200 });

      return new Response(null, { status: 404 });
    }) as typeof fetch;

    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const updates = yield* UpdateService.UpdateService;
            const statusWhileBusy = yield* updates.autoInstallStatus();

            expect(statusWhileBusy).toEqual({
              installRequested: false,
              busy: true,
              autoUpdate: true,
            });

            yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 40)));
            expect(updatedVersions).toEqual([]);

            busy = false;
            for (let i = 0; i < 40 && updatedVersions.length === 0; i += 1) {
              yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 15)));
            }

            expect(updatedVersions).toEqual(["0.8.0"]);
            expect(NodeFS.readFileSync(binaryPath, "utf8")).toBe("auto-v0.8.0");
          }).pipe(
            Effect.provide(
              makeTestLayer("0.7.0", {
                repoRoot: dir,
                fetchFn,
                cliBinaryPath: binaryPath,
                platform: "linux",
                arch: "x64",
                isBusy: () => Effect.sync(() => busy),
                autoUpdate: true,
                autoUpdateInitialDelayMs: 5,
                autoUpdateIntervalMs: 15,
                onBinaryUpdated: (version) => updatedVersions.push(version),
              }),
            ),
          ),
        ),
      );
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});
