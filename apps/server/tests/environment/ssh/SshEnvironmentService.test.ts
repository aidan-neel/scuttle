import { afterEach, describe, expect, it } from "bun:test";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { EnvironmentId, SshHostInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { makeAppLayer } from "../../../src/server.ts";
import { SshEnvironmentService } from "../../../src/services/environment/ssh/SshEnvironmentService.ts";
import { useTempDirs } from "../../support/tempDirs.ts";
import { makeWaitUntil } from "../../support/wait.ts";
import { makeFakeSshHost, sshFailure } from "./fakeSshHost.ts";

const DEVBOX: SshHostInput = { label: "Devbox", target: "dev@devbox", port: 2222 };
const HEALTH = {
  status: "ok",
  service: "scuttle-server",
  version: "0.9.8",
  uptimeMs: 1,
  databaseReady: true,
  timestamp: "2026-12-07T00:00:00.000Z",
};

const cleanup: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});

const dirs = useTempDirs();
const waitUntil = makeWaitUntil(8_000);

const serve = (respond: () => Response) => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: respond });
  cleanup.push(() => server.stop(true));

  return server.port ?? 0;
};
const serveScuttle = () => serve(() => Response.json(HEALTH));

const openService = async (
  host: ReturnType<typeof makeFakeSshHost>,
  dbPath = join(dirs.make("scuttle-ssh-"), "state.sqlite"),
) => {
  const runtime = ManagedRuntime.make(
    makeAppLayer({ dbPath }, undefined, undefined, undefined, {
      sshEnvironmentOptions: {
        runner: host.runner,
        spawnSsh: host.spawnSsh,
        sshConfigPath: join(dirname(dbPath), "config"),
      },
    }),
  );
  cleanup.push(() => runtime.dispose());
  const service = await runtime.runPromise(SshEnvironmentService);
  const stateOf = async (id: EnvironmentId) => (await runtime.runPromise(service.get(id))).state;

  return {
    ...service,
    dbPath,
    run: runtime.runPromise,
    dispose: () => runtime.dispose(),
    stateOf,
    settled: async (id: EnvironmentId) => {
      await waitUntil(async () => (await stateOf(id)).kind !== "connecting");
      return stateOf(id);
    },
  };
};

describe("SshEnvironmentService", () => {
  it("connects to a running server and reports what the host says about itself", async () => {
    const host = makeFakeSshHost({ port: serveScuttle() });
    const ssh = await openService(host);
    const added = await ssh.run(ssh.add(DEVBOX));

    expect(added.state).toEqual({ kind: "connecting" });
    expect(added.environment.id).toStartWith("ssh_");
    expect(await ssh.settled(added.environment.id)).toMatchObject({ kind: "connected" });
    expect(await ssh.run(ssh.list())).toMatchObject([
      {
        ssh: DEVBOX,
        environment: {
          name: "Devbox",
          hostname: "devbox.lan",
          os: "linux",
          scuttleVersion: "0.9.8",
          status: "online",
        },
      },
    ]);
    expect(host.starts).toHaveLength(0);

    const { baseUrl } = await ssh.run(ssh.endpoint(added.environment.id));
    expect(await (await fetch(`${baseUrl}/api/health`)).json()).toEqual(HEALTH);
  });

  it("suggests the hosts in the ssh config that aren't saved yet", async () => {
    const ssh = await openService(makeFakeSshHost({ port: serveScuttle() }));
    expect(await ssh.run(ssh.configHosts())).toEqual([]);

    writeFileSync(
      join(dirname(ssh.dbPath), "config"),
      "Host devbox\n  User dev\nHost alias\n  HostName devbox\n  User dev\nHost gpu\n",
    );
    await ssh.run(ssh.add(DEVBOX));
    expect(await ssh.run(ssh.configHosts())).toEqual([{ alias: "gpu", address: "gpu" }]);
  });

  it("starts Scuttle on the host when nothing answers", async () => {
    const host = makeFakeSshHost({ port: null });
    host.onStart(() => host.serveOn(serveScuttle()));
    const ssh = await openService(host);
    const { environment } = await ssh.run(ssh.add(DEVBOX));

    expect(await ssh.settled(environment.id)).toMatchObject({ kind: "connected" });
    expect(host.starts).toHaveLength(1);
  });

  it("refuses a port that another program serves", async () => {
    const host = makeFakeSshHost({ port: serve(() => new Response("hello")) });
    const ssh = await openService(host);
    const { environment } = await ssh.run(ssh.add(DEVBOX));

    expect(await ssh.settled(environment.id)).toMatchObject({
      kind: "failed",
      reason: "port_in_use",
    });
    expect(host.starts).toHaveLength(0);
    expect(host.openTunnels()).toBe(0);
  });

  it("saves nothing when the host refuses the login", async () => {
    const host = makeFakeSshHost({ port: null });
    host.answerFacts(sshFailure("dev@devbox: Permission denied (publickey)."));
    const ssh = await openService(host);

    const error = await ssh.run(Effect.flip(ssh.add(DEVBOX)));
    expect(error.reason).toBe("auth");
    expect(await ssh.run(ssh.list())).toEqual([]);
  });

  it("reconnects after the tunnel drops, then stops at a failure the user must fix", async () => {
    const host = makeFakeSshHost({ port: serveScuttle() });
    const ssh = await openService(host);
    const { id } = (await ssh.run(ssh.add(DEVBOX))).environment;
    await ssh.settled(id);

    host.dropTunnels();
    await waitUntil(async () => (await ssh.stateOf(id)).kind === "connecting");
    expect(await ssh.settled(id)).toMatchObject({ kind: "connected" });

    host.answerFacts(sshFailure("dev@devbox: Permission denied (publickey)."));
    host.dropTunnels();
    await waitUntil(async () => (await ssh.stateOf(id)).kind === "failed");
    const logins = host.logins.length;
    await Bun.sleep(1_500);
    expect(host.logins).toHaveLength(logins);
    const error = await ssh.run(Effect.flip(ssh.endpoint(id)));
    expect(error.reason).toBe("auth");
  }, 20_000);

  it("reconnects saved hosts at startup, keeps the id on edit, and closes the tunnel on remove", async () => {
    const host = makeFakeSshHost({ port: serveScuttle() });
    const first = await openService(host);
    const { id } = (await first.run(first.add(DEVBOX))).environment;
    await first.settled(id);
    await first.dispose();
    expect(host.openTunnels()).toBe(0);

    const ssh = await openService(host, first.dbPath);
    expect(await ssh.settled(id)).toMatchObject({ kind: "connected" });

    const edited = await ssh.run(ssh.update(id, { label: "Renamed", target: "dev@other" }));
    expect(edited.environment).toMatchObject({ id, name: "Renamed" });
    expect(host.logins).toContain("dev@other");
    await ssh.settled(id);
    expect(host.openTunnels()).toBe(1);

    await ssh.run(ssh.remove(id));
    expect(host.openTunnels()).toBe(0);
    expect(await ssh.run(ssh.list())).toEqual([]);
    expect((await ssh.run(Effect.flip(ssh.get(id)))).reason).toBe("not_found");
  }, 20_000);
});
