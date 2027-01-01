import { describe, expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { createToken } from "../../../src/auth/secretToken.ts";
import { publishServerToken } from "../../../src/auth/serverToken.ts";
import { makeRemoteScuttle } from "../../../src/services/environment/ssh/remoteScuttle.ts";
import { useTempDirs } from "../../support/tempDirs.ts";
import { makeFakeSshHost } from "./fakeSshHost.ts";
import { DEVBOX, useSshServices } from "./sshServiceHarness.ts";

const { openService, serveLockedScuttle, serveScuttle, waitUntil } = useSshServices();
const dirs = useTempDirs();

describe("SSH sign-in", () => {
  it("reads the token over ssh and uses it for the tunnel", async () => {
    const token = createToken();
    const host = makeFakeSshHost({ port: serveLockedScuttle(() => token), token });
    const ssh = await openService(host);
    const { environment } = await ssh.run(ssh.add(DEVBOX));

    expect(await ssh.settled(environment.id)).toMatchObject({ kind: "connected" });
    expect(await ssh.run(ssh.endpoint(environment.id))).toMatchObject({ token });
    expect(host.starts).toHaveLength(0);
  });

  it("signs in again after the server restarts with a new token", async () => {
    let token = createToken();
    const port = serveLockedScuttle(() => token);
    const host = makeFakeSshHost({ port, token });
    const ssh = await openService(host);
    const { id } = (await ssh.run(ssh.add(DEVBOX))).environment;
    await ssh.settled(id);

    token = createToken();
    host.serveOn(port, token);
    host.dropTunnels();
    await waitUntil(async () => (await ssh.stateOf(id)).kind === "connecting");
    expect(await ssh.settled(id)).toMatchObject({ kind: "connected" });
    expect(await ssh.run(ssh.endpoint(id))).toMatchObject({ token });
  }, 20_000);

  it("refuses a server whose token this ssh user can't read", async () => {
    const host = makeFakeSshHost({ port: serveLockedScuttle(createToken), token: createToken() });
    const ssh = await openService(host);
    const { environment } = await ssh.run(ssh.add(DEVBOX));

    expect(await ssh.settled(environment.id)).toMatchObject({
      kind: "failed",
      reason: "port_in_use",
    });
    expect(host.openTunnels()).toBe(0);
  }, 20_000);

  it("still connects to an older server that has no login", async () => {
    const host = makeFakeSshHost({ port: serveScuttle() });
    const ssh = await openService(host);
    const { environment } = await ssh.run(ssh.add(DEVBOX));

    expect(await ssh.settled(environment.id)).toMatchObject({ kind: "connected" });
    expect(host.tokenReads).toHaveLength(0);
  });

  it("finds the tokens of the CLI and the desktop app in a real shell", async () => {
    const home = dirs.make("scuttle-home-");
    const [cli, desktop] = [createToken(), createToken()];
    publishServerToken(join(home, ".scuttle"), cli);
    publishServerToken(join(home, ".local/share/dev.scuttle.app"), desktop);
    mkdirSync(join(home, ".local/share/scuttle"), { recursive: true });
    writeFileSync(join(home, ".local/share/scuttle/server-token"), "not a token\n");

    const remote = makeRemoteScuttle(
      (_command, args) =>
        Effect.sync(() => {
          const run = Bun.spawnSync(["sh", "-c", args.at(-1) ?? ""], {
            env: { HOME: home, PATH: process.env.PATH },
          });
          return {
            code: run.exitCode,
            stdout: run.stdout.toString(),
            stderr: run.stderr.toString(),
          };
        }),
      DEVBOX,
    );
    expect(await Effect.runPromise(remote.readServerTokens())).toEqual([cli, desktop]);
  });
});
