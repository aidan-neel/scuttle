import { describe, expect, it } from "bun:test";
import type { EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { makeFakeSshHost, sshFailure } from "./fakeSshHost.ts";
import { DEVBOX, HEALTH, useSshServices } from "./sshServiceHarness.ts";

const SLEEPER = { ...DEVBOX, connectOnDemand: true };
const IDLE_MS = 300;

const { openService, serve, waitUntil } = useSshServices();

/** A host whose Scuttle server reports one thread in `status()`. */
const makeHost = (status = () => "idle") =>
  makeFakeSshHost({
    port: serve((request) =>
      new URL(request.url).pathname === "/api/workspace"
        ? Response.json({ threads: [{ status: { kind: status() } }] })
        : Response.json(HEALTH),
    ),
  });

const setup = async (host = makeHost()) => {
  const ssh = await openService(host, { idleTimeoutMs: IDLE_MS });
  const { id } = (await ssh.run(ssh.add(SLEEPER))).environment;
  const idles = () => waitUntil(async () => (await ssh.stateOf(id)).kind === "idle");

  return { host, ssh, id, idles, use: () => ssh.run(ssh.endpoint(id)) };
};

const expectAsleep = async (
  { ssh, host }: Pick<Awaited<ReturnType<typeof setup>>, "ssh" | "host">,
  id: EnvironmentId,
) => {
  const logins = host.logins.length;
  for (const use of ["reuse", "background"] as const) {
    expect(await ssh.run(Effect.flip(ssh.endpoint(id, use)))).toMatchObject({ reason: "connect" });
  }
  expect(await ssh.run(ssh.list())).toMatchObject([
    { environment: { status: "idle" }, state: { kind: "idle" } },
  ]);
  await Bun.sleep(1_500);
  expect(host.logins).toHaveLength(logins);
  expect(host.openTunnels()).toBe(0);
};

describe("an on-demand SSH host", () => {
  it("disconnects when idle, stays asleep, and connects on the next use", async () => {
    const { host, ssh, id, idles, use } = await setup();
    expect(await ssh.settled(id)).toMatchObject({ kind: "connected" });

    await idles();
    await expectAsleep({ ssh, host }, id);

    const logins = host.logins.length;
    const [first, second] = await Promise.all([use(), use()]);
    expect(second).toEqual(first);
    expect(host.logins).toHaveLength(logins + 1);
    expect(await (await fetch(`${first.baseUrl}/api/health`)).json()).toEqual(HEALTH);
    expect(host.openTunnels()).toBe(1);

    await idles();
    await ssh.run(ssh.reconnect(id));
    expect(await ssh.settled(id)).toMatchObject({ kind: "connected" });
    await ssh.run(ssh.remove(id));
    expect(host.openTunnels()).toBe(0);
  }, 20_000);

  it("isn't contacted at startup", async () => {
    const { host, ssh, id } = await setup();
    await ssh.settled(id);
    await ssh.dispose();

    const restarted = await openService(host, { dbPath: ssh.dbPath, idleTimeoutMs: IDLE_MS });
    await expectAsleep({ ssh: restarted, host }, id);
    await restarted.run(restarted.endpoint(id));
    expect(await restarted.stateOf(id)).toMatchObject({ kind: "connected" });
  }, 20_000);

  it("isn't reconnected after a drop until it is used", async () => {
    const { host, ssh, id, idles, use } = await setup();
    await use();
    host.dropTunnels();
    await idles();
    await expectAsleep({ ssh, host }, id);

    await use();
    expect(host.openTunnels()).toBe(1);
  }, 20_000);

  it("stays connected while it is used or a turn runs there, but not for background work", async () => {
    let status = "idle";
    const { host, ssh, id, use, idles } = await setup(makeHost(() => status));
    await use();
    const logins = host.logins.length;
    const during = async (run: () => Promise<unknown>) => {
      for (const end = Date.now() + 4 * IDLE_MS; Date.now() < end; await Bun.sleep(50)) await run();
    };

    await during(() => ssh.run(ssh.endpoint(id, "reuse")));
    status = "running";
    await during(async () => expect(await ssh.stateOf(id)).toMatchObject({ kind: "connected" }));
    expect(host.logins).toHaveLength(logins);

    status = "needs-input";
    await during(() => ssh.run(Effect.ignore(ssh.endpoint(id, "background"))));
    await idles();
    expect(host.logins).toHaveLength(logins);
  }, 20_000);

  it("tries again on use after a failure, unless the user has to fix it first", async () => {
    const { host, ssh, id, use, idles } = await setup();
    await idles();
    host.answerFacts(sshFailure("ssh: connect to host devbox port 22: Connection timed out"));
    expect(await ssh.run(Effect.flip(ssh.endpoint(id)))).toMatchObject({ reason: "connect" });
    expect(await ssh.run(ssh.list())).toMatchObject([{ environment: { status: "offline" } }]);
    host.answerFacts(sshFailure("dev@devbox: Permission denied (publickey)."));
    expect(await ssh.run(Effect.flip(ssh.endpoint(id)))).toMatchObject({ reason: "auth" });

    const logins = host.logins.length;
    expect(await ssh.run(Effect.flip(ssh.endpoint(id)))).toMatchObject({ reason: "auth" });
    expect(host.logins).toHaveLength(logins);
    expect(await use().catch(() => "still failed")).toBe("still failed");
  }, 20_000);

  it("gives the login time to wake the host, and leaves other hosts alone", async () => {
    const calls: Array<{ readonly args: ReadonlyArray<string>; readonly timeoutMs?: number }> = [];
    const host = makeHost();
    const ssh = await openService({
      ...host,
      runner: (command, args, options) => {
        calls.push({ args, ...options });
        return host.runner(command, args, options);
      },
    });
    await ssh.run(ssh.add(DEVBOX));
    expect(calls[0]).toMatchObject({ timeoutMs: 30_000 });
    expect(calls[0]?.args).not.toContain("ConnectTimeout=150");

    calls.length = 0;
    await ssh.run(ssh.add(SLEEPER));
    const wake = calls.find(({ timeoutMs }) => timeoutMs === 150_000);
    expect(wake?.args.slice(0, 2)).toEqual(["-o", "ConnectTimeout=150"]);
  });
});
