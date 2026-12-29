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
import * as UpdateService from "../../src/services/UpdateService.ts";
import { handleUpdateApiRequest } from "../../src/updateRoutes.ts";
import { removeDir } from "../support/removeDir.ts";

const dirs: string[] = [];
const savedEnv = process.env.SCUTTLE_AUTO_UPDATE;

const makeDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-update-settings-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
  if (savedEnv === undefined) delete process.env.SCUTTLE_AUTO_UPDATE;
  else process.env.SCUTTLE_AUTO_UPDATE = savedEnv;
});

const layerFor = (
  dir: string,
  config: ServerConfig.ServerConfigOverrides,
  options: UpdateService.UpdateServiceOptions = {},
) => {
  const configLayer = ServerConfig.layer({
    dbPath: NodePath.join(dir, "test.sqlite"),
    dataDir: dir,
    version: "0.1.0",
    ...config,
  });
  const base = Layer.mergeAll(configLayer, EventBus.layer).pipe((shared) =>
    Layer.provideMerge(Sqlite.layer, shared),
  );
  const providers = Layer.provideMerge(ProviderService.layer, base);

  return Layer.provideMerge(
    UpdateService.makeLayer({
      repoRoot: dir,
      fetchFn: (async (input: string | URL | Request) =>
        String(input).includes("@anthropic-ai/claude-code")
          ? Response.json({ version: "2.0.0" })
          : new Response(null, { status: 404 })) as typeof fetch,
      runner: async () => ({ ok: false, exitCode: 1, stdout: "", stderr: "" }),
      autoUpdate: true,
      autoUpdateInitialDelayMs: 5,
      autoUpdateIntervalMs: 10,
      ...options,
    }),
    providers,
  );
};

const saveSetting = (body: unknown) => {
  const url = new URL("http://localhost/api/updates/settings");
  return handleUpdateApiRequest(
    new Request(url.href, { method: "POST", body: JSON.stringify(body) }),
    url,
  );
};

const currentMode = Effect.gen(function* () {
  const updates = yield* UpdateService.UpdateService;
  return (yield* updates.getOverview()).providerAutoUpdate;
});

describe("automatic provider update setting", () => {
  it("starts off, keeps the saved choice after a restart, and rejects a bad body", async () => {
    const dir = makeDir();
    const session = <A, E>(
      body: Effect.Effect<A, E, UpdateService.UpdateService | ProviderService.ProviderService>,
    ) => Effect.runPromise(body.pipe(Effect.provide(layerFor(dir, {})), Effect.scoped));

    expect(await session(currentMode)).toBe("off");
    const [bad, saved] = await session(
      Effect.all([
        saveSetting({ autoUpdateProviders: "yes" }),
        saveSetting({ autoUpdateProviders: true }),
      ]),
    );
    expect(bad?.status).toBe(400);
    expect(await saved?.json()).toEqual({ autoUpdateProviders: true });
    expect(await session(currentMode)).toBe("on");

    process.env.SCUTTLE_AUTO_UPDATE = "off";
    expect(await session(currentMode)).toBe("blocked");
  });

  it.skipIf(process.platform === "win32")(
    "updates a provider in the desktop app's server once turned on, and reports it as busy",
    async () => {
      const dir = makeDir();
      const claude = NodePath.join(dir, "claude");
      const writeCli = (version: string) =>
        NodeFS.writeFileSync(claude, `#!/bin/sh\necho "claude ${version}"\n`, { mode: 0o755 });
      writeCli("1.0.0");
      const commands: Array<readonly string[]> = [];
      const installing = Promise.withResolvers<void>();
      const updated = Promise.withResolvers<void>();

      const layer = layerFor(
        dir,
        { cloud: { isDesktop: true } },
        {
          runner: async (cmd) => {
            if (cmd[0] !== claude) return { ok: false, exitCode: 1, stdout: "", stderr: "" };
            commands.push(cmd);
            updated.resolve();
            await installing.promise;
            writeCli("2.0.0");
            return { ok: true, exitCode: 0, stdout: "", stderr: "" };
          },
        },
      );

      await Effect.runPromise(
        Effect.gen(function* () {
          const providers = yield* ProviderService.ProviderService;
          const updates = yield* UpdateService.UpdateService;
          const id = ProviderId.make("claude");
          yield* providers.updateConfig(id, { binaryPath: claude });
          yield* Effect.sleep("50 millis");
          expect(commands).toEqual([]);

          yield* updates.updateSettings({ autoUpdateProviders: true });
          yield* Effect.promise(() => updated.promise);
          expect((yield* updates.autoInstallStatus()).busy).toBe(true);
          installing.resolve();

          while ((yield* updates.autoInstallStatus()).busy) yield* Effect.sleep("5 millis");
          expect((yield* updates.checkProvider(id)).currentVersion).toBe("2.0.0");
          expect(commands).toEqual([[claude, "update"]]);
        }).pipe(Effect.provide(layer), Effect.scoped),
      );
    },
  );
});
