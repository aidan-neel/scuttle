import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as ServerConfig from "../../src/config.ts";
import serverPackage from "../../package.json";
import { removeDir } from "../support/removeDir.ts";

const populateDataDir = async (overrides: Partial<ServerConfig.ServerConfigValues>) => {
  const runtime = ManagedRuntime.make(ServerConfig.layer(overrides));
  const { dataDir, worktreeRoot } = await runtime.runPromise(
    Effect.gen(function* () {
      return yield* ServerConfig.ServerConfig;
    }),
  );
  NodeFS.mkdirSync(NodePath.join(worktreeRoot, "repo"), { recursive: true });
  await runtime.dispose();
  return dataDir;
};

describe("ServerConfig.layer", () => {
  test("uses the package version unless the entrypoint supplies its own", () => {
    expect(ServerConfig.defaultServerConfig().version).toBe(serverPackage.version);
    expect(ServerConfig.defaultServerConfig({ version: "1.2.3" }).version).toBe("1.2.3");
  });

  test("removes the generated data directory when an in-memory server is disposed", async () => {
    const dataDir = await populateDataDir({ dbPath: ":memory:" });

    expect(NodeFS.existsSync(dataDir)).toBe(false);
  });

  test("keeps an explicit data directory when an in-memory server is disposed", async () => {
    const explicit = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-config-test-"));
    try {
      await populateDataDir({ dbPath: ":memory:", dataDir: explicit });

      expect(NodeFS.existsSync(explicit)).toBe(true);
    } finally {
      removeDir(explicit);
    }
  });
});
