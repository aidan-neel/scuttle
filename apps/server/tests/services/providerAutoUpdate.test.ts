import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ProviderKind, ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { runCliTurn } from "../../src/providers/cliUpdateGate.ts";
import { codexAdapter } from "../../src/providers/codexAdapter.ts";
import { runHarnessTurn } from "../../src/providers/registry.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { makeProviderAutoUpdate } from "../../src/services/providerAutoUpdate.ts";
import { makeProviderUpdater } from "../../src/services/providerUpdater.ts";
import type { CommandResult, CommandRunner } from "../../src/services/updateHelpers.ts";
import { removeDir } from "../support/removeDir.ts";

const NEWEST = "2.0.0";
const done: CommandResult = { ok: true, exitCode: 0, stdout: "", stderr: "" };
const failed: CommandResult = { ok: false, exitCode: 1, stdout: "", stderr: "disk full" };

let dir = "";
beforeEach(() => {
  dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-auto-")));
});
afterEach(() => {
  NodeFS.chmodSync(dir, 0o755);
  removeDir(dir);
});

const installCli = (path: string): string => {
  const file = NodePath.join(dir, path);
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, "cli");
  return file;
};

const snapshotOf = (
  kind: ProviderKind,
  resolvedPath: string,
  patch: Partial<ProviderSnapshot> = {},
): ProviderSnapshot => ({
  id: ProviderId.make(kind),
  kind,
  name: kind,
  enabled: true,
  status: "ready",
  version: "1.0.0",
  binaryPath: "",
  resolvedPath,
  launchArgs: "",
  models: [],
  checkedAt: "2026-12-28T00:00:00.000Z",
  ...patch,
});

const setup = (initial: ReadonlyArray<ProviderSnapshot>) => {
  const installed = new Map<string, ProviderSnapshot>(initial.map((s) => [s.id, s]));
  const probed = new Map(installed);
  const state = { enabled: true, busy: false, latest: NEWEST };
  const commands: Array<readonly string[]> = [];
  const logs: string[] = [];
  let respond: CommandRunner = async () => done;

  const install = (id: string, version: string) => {
    const current = installed.get(id);
    if (current !== undefined) installed.set(id, { ...current, version });
  };
  const runner: CommandRunner = (cmd, options) => {
    commands.push(cmd);
    return respond(cmd, options);
  };
  const providers = {
    listSnapshots: () => Effect.sync(() => [...probed.values()]),
    refreshOne: (id: ProviderId) =>
      Effect.sync(() => {
        const snapshot = installed.get(id)!;
        probed.set(id, snapshot);
        return snapshot;
      }),
  };
  const updater = makeProviderUpdater({
    providers,
    fetchFn: (async () => Response.json({ version: state.latest })) as unknown as typeof fetch,
    runner,
    cacheTtlMs: 0,
    makeError: (message) => ({ message }),
  });
  const tick = makeProviderAutoUpdate({
    providers,
    updater,
    runner,
    isEnabled: () => state.enabled,
    isBusy: () => Effect.sync(() => state.busy),
  });
  const logger = Logger.make(({ message }) => {
    logs.push(String(message));
  });

  return {
    state,
    commands,
    logs,
    install,
    updater,
    onCommand: (next: CommandRunner) => {
      respond = next;
    },
    run: <A>(body: (step: Effect.Effect<void>) => Effect.Effect<A>) =>
      Effect.runPromise(
        body(tick).pipe(
          Effect.provide(TestClock.layer()),
          Effect.provide(Logger.layer([logger])),
          Effect.scoped,
        ),
      ),
  };
};

const once = (step: Effect.Effect<void>) => step;

describe("automatic provider CLI updates", () => {
  it("updates every enabled provider with a newer version, one at a time", async () => {
    const claude = installCli("bin/claude");
    const devin = installCli("bin/devin");
    const h = setup([
      snapshotOf("claude", claude),
      snapshotOf("codex", installCli("bin/codex"), { enabled: false }),
      snapshotOf("opencode", installCli("bin/opencode"), { version: NEWEST }),
      snapshotOf("antigravity", installCli("bin/agy")),
      snapshotOf("devin", devin),
    ]);
    let running = 0;
    let mostAtOnce = 0;
    h.onCommand(async ([exe]) => {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await Bun.sleep(5);
      h.install(exe === claude ? "claude" : "devin", NEWEST);
      running -= 1;
      return done;
    });

    await h.run(once);

    expect(h.commands).toEqual([
      [claude, "update"],
      [devin, "update"],
    ]);
    expect(mostAtOnce).toBe(1);
    expect(h.logs).toEqual([
      "Updated claude from v1.0.0 to v2.0.0.",
      "Updated devin from v1.0.0 to v2.0.0.",
    ]);
  });

  it("does nothing while the setting is off or a turn is active", async () => {
    const h = setup([snapshotOf("claude", installCli("claude"))]);

    h.state.enabled = false;
    await h.run(once);
    h.state.enabled = true;
    h.state.busy = true;
    await h.run(once);
    expect(h.commands).toEqual([]);

    h.state.busy = false;
    await h.run(once);
    expect(h.commands).toHaveLength(1);
  });

  it("stops after the current provider when a turn starts", async () => {
    const claude = installCli("claude");
    const h = setup([snapshotOf("claude", claude), snapshotOf("devin", installCli("devin"))]);
    h.onCommand(async () => {
      h.state.busy = true;
      h.install("claude", NEWEST);
      return done;
    });

    await h.run(once);

    expect(h.commands).toEqual([[claude, "update"]]);
  });

  it("skips a provider that runs a turn outside any thread, such as a review", async () => {
    const h = setup([snapshotOf("claude", installCli("claude"))]);
    const review = Promise.withResolvers<{ finalText: string }>();
    const turn = runCliTurn("claude", new AbortController().signal, () => review.promise);

    await h.run(once);
    expect(h.commands).toEqual([]);

    review.resolve({ finalText: "done" });
    await turn;
    await h.run(once);
    expect(h.commands).toHaveLength(1);
  });

  it("probes again first, so a CLI that already updated itself is left alone", async () => {
    const h = setup([snapshotOf("claude", installCli("claude"))]);
    h.install("claude", "2.1.0");

    await h.run(once);

    expect(h.commands).toEqual([]);
  });

  it("leaves a prerelease install on its channel", async () => {
    const h = setup([snapshotOf("codex", installCli("codex"), { version: "1.9.0-alpha.2" })]);

    await h.run(once);

    expect(h.commands).toEqual([]);
  });

  it("tries a failed version again only after a day, and logs it once", async () => {
    const h = setup([snapshotOf("claude", installCli("claude"))]);
    h.onCommand(async () => failed);

    await h.run((step) =>
      Effect.gen(function* () {
        yield* step;
        yield* TestClock.adjust("23 hours");
        yield* step;
        expect(h.commands).toHaveLength(1);

        yield* TestClock.adjust("2 hours");
        yield* step;
        expect(h.commands).toHaveLength(2);
      }),
    );

    expect(h.logs).toEqual([
      "Automatic claude update to v2.0.0 failed: Failed to update claude: disk full",
    ]);
  });

  it("tries again at once when a newer version is out", async () => {
    const h = setup([snapshotOf("claude", installCli("claude"))]);
    h.onCommand(async () => failed);

    await h.run(once);
    h.state.latest = "2.0.1";
    await h.run(once);

    expect(h.commands).toHaveLength(2);
    expect(h.logs).toHaveLength(2);
  });

  it("backs off when the command succeeds but the version stays the same", async () => {
    const h = setup([snapshotOf("claude", installCli("claude"))]);

    await h.run(once);
    await h.run(once);

    expect(h.commands).toHaveLength(1);
    expect(h.logs[0]).toContain("The update command finished, but claude is at v1.0.0.");
  });

  it("runs npm only when it replaces the installed copy", async () => {
    const cli = installCli("node-20/lib/node_modules/@openai/codex/bin/codex.js");
    const h = setup([snapshotOf("codex", cli)]);
    const npm = { root: NodePath.join(dir, "node-22/lib/node_modules") };
    h.onCommand(async (cmd) => {
      if (cmd[1] === "root") return { ...done, stdout: npm.root };
      h.install("codex", NEWEST);
      return done;
    });

    await h.run(once);
    expect(h.commands).toEqual([["npm", "root", "-g"]]);

    npm.root = NodePath.join(dir, "node-20/lib/node_modules");
    h.state.latest = "2.0.1";
    await h.run(once);
    expect(h.commands.at(-1)).toEqual(["npm", "install", "-g", "@openai/codex@latest"]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "leaves a CLI in a read-only folder alone and shows it as managed elsewhere",
    async () => {
      const h = setup([snapshotOf("codex", installCli("codex"))]);
      NodeFS.chmodSync(dir, 0o555);

      await h.run(once);
      const status = await h.run(() =>
        h.updater.checkProvider(ProviderId.make("codex")).pipe(Effect.orDie),
      );

      expect(h.commands).toEqual([]);
      expect(h.logs).toEqual([]);
      expect(status).toMatchObject({
        status: "manual",
        canSelfUpdate: false,
        message: `Managed elsewhere. Scuttle can't write to ${dir}.`,
      });
      const clicked = await h.run(() =>
        h.updater.updateProvider(ProviderId.make("codex")).pipe(Effect.flip, Effect.orDie),
      );
      expect(clicked.message).toContain("Managed elsewhere.");
      expect(h.commands).toEqual([]);
    },
  );
});

describe("turns during a provider update", () => {
  const startUpdate = () => {
    const h = setup([snapshotOf("claude", installCli("claude"))]);
    const installing = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    h.onCommand(async () => {
      started.resolve();
      await installing.promise;
      h.install("claude", NEWEST);
      return done;
    });
    return { finish: installing.resolve, started: started.promise, update: h.run(once) };
  };

  it("waits for the update of its own provider and no other", async () => {
    const { finish, started, update } = startUpdate();
    await started;
    const order: string[] = [];
    const spies = [claudeAdapter, codexAdapter].map((adapter) =>
      spyOn(adapter, "runTurn").mockImplementation(async () => {
        order.push(adapter.kind);
        return {};
      }),
    );
    const input = { signal: new AbortController().signal } as HarnessTurnInput;

    try {
      const claude = runHarnessTurn(claudeAdapter, input);
      await runHarnessTurn(codexAdapter, input);
      order.push("updated");
      finish();
      await Promise.all([update, claude]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }

    expect(order).toEqual(["codex", "updated", "claude"]);
  });

  it("can be stopped while it waits", async () => {
    const { finish, started, update } = startUpdate();
    await started;
    const controller = new AbortController();
    let ran = false;
    const turn = runCliTurn("claude", controller.signal, async () => {
      ran = true;
      return {};
    });

    controller.abort();
    expect(await turn).toEqual({ interrupted: true });
    finish();
    await update;

    expect(ran).toBe(false);
  });
});
