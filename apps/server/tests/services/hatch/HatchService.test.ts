import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HatchStatus } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { makeAppLayer } from "../../../src/server.ts";
import type { DeviceCommandRunner } from "../../../src/services/device/DeviceHost.ts";
import { makeLocalRunner } from "../../../src/services/device/deviceProcess.ts";
import { SshEnvironmentService } from "../../../src/services/environment/ssh/SshEnvironmentService.ts";
import { parseHatchAddress } from "../../../src/services/hatch/hatchApi.ts";
import { pinHostKey } from "../../../src/services/hatch/hatchHostKey.ts";
import { makeFakeSshHost, sshFailure } from "../../environment/ssh/fakeSshHost.ts";
import { HEALTH } from "../../environment/ssh/sshServiceHarness.ts";
import { apiRequest } from "../../support/appRun.ts";
import { useTempDirs } from "../../support/tempDirs.ts";
import { waitUntil } from "../../support/wait.ts";
import { DEVICE_CODE, HOST_KEY, makeStubHatch, refused, TOKEN, USER_CODE } from "./stubHatch.ts";

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});

const dirs = useTempDirs();
const decodeStatus = Schema.decodeUnknownSync(HatchStatus);

const setup = () => {
  const hatch = makeStubHatch();
  cleanup.push(hatch.stop);
  const scuttle = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json(HEALTH) });
  cleanup.push(() => scuttle.stop(true));
  const host = makeFakeSshHost({ port: scuttle.port ?? 0 });
  const dataDir = dirs.make("scuttle-hatch-");
  const knownHosts = join(dataDir, "home/.ssh/known_hosts");
  const ssh: Array<ReadonlyArray<string>> = [];
  const local = makeLocalRunner(process.env);
  const runner: DeviceCommandRunner = (command, args, options) => {
    if (command === "ssh-keygen") return local(command, args, options);
    ssh.push(args);
    return host.runner(command, args, options);
  };

  const open = () => {
    const runtime = ManagedRuntime.make(
      makeAppLayer(
        { dbPath: join(dataDir, "test.sqlite"), dataDir },
        undefined,
        undefined,
        undefined,
        {
          sshEnvironmentOptions: {
            runner,
            spawnSsh: host.spawnSsh,
            sshConfigPath: join(dataDir, "config"),
          },
          hatchOptions: { runner, knownHostsPath: knownHosts, secondMs: 1 },
        },
      ),
    );
    cleanup.push(() => runtime.dispose());
    const replies: string[] = [];

    const api = async (method: string, path: string, body?: unknown) => {
      const response = await runtime.runPromise(apiRequest(method, `/api/hatch${path}`, body));
      if (response === null) throw new Error(`No route for ${method} ${path}.`);
      const text = await response.text();
      replies.push(text);

      return { status: response.status, body: JSON.parse(text) as unknown };
    };
    const status = async () => decodeStatus((await api("GET", "")).body);
    const reach = async (done: (current: HatchStatus) => boolean) => {
      await waitUntil(async () => done(await status()));
      return status();
    };
    const connect = async () => {
      await api("POST", "/connect", { address: hatch.origin });
      return reach((current) => current.kind !== "approving");
    };
    const create = async (input: object = { name: "api-work" }) => {
      const created = await api("POST", "/machines", input);
      expect(created).toMatchObject({ status: 201 });
      return reach(
        (current) => current.kind !== "connected" || current.machine?.kind !== "creating",
      );
    };
    const hosts = async () =>
      runtime.runPromise((await runtime.runPromise(SshEnvironmentService)).list());

    return {
      api,
      status,
      reach,
      connect,
      create,
      hosts,
      replies,
      dispose: () => runtime.dispose(),
    };
  };

  return { hatch, host, dataDir, knownHosts, ssh, open };
};

describe("connecting", () => {
  test("shows the code, then connects once the user approves it", async () => {
    const { hatch, dataDir, open } = setup();
    hatch.answerPolls("authorization_pending", "slow_down", "authorization_pending", "approved");
    const app = open();
    expect(await app.status()).toEqual({ kind: "disconnected", error: null });

    const started = await app.api("POST", "/connect", { address: hatch.origin });
    expect(started.body).toEqual({
      kind: "approving",
      address: hatch.origin,
      userCode: USER_CODE,
      approvalUrl: `${hatch.origin}/connect?code=${USER_CODE}`,
    });
    expect(await app.reach((current) => current.kind !== "approving")).toEqual({
      kind: "connected",
      address: hatch.origin,
      user: "ada",
      machine: null,
    });
    expect(hatch.sent("POST /connect/token")).toHaveLength(4);

    const key = join(dataDir, "hatch/id_ed25519");
    expect(statSync(key).mode & 0o777).toBe(0o600);
    expect(statSync(join(dataDir, "hatch/connection.json")).mode & 0o777).toBe(0o600);
    expect(statSync(join(dataDir, "hatch")).mode & 0o777).toBe(0o700);
    const registered = JSON.parse(hatch.sent("POST /computers")[0]?.body ?? "") as unknown;
    expect(registered).toEqual({
      computer: expect.stringMatching(/^scuttle-[A-Za-z0-9-]{0,40}-[0-9a-f]{8}$/),
      publicKey: expect.stringMatching(/^ssh-ed25519 \S+ scuttle$/),
    });

    await app.dispose();
    expect(await open().status()).toMatchObject({ kind: "connected", user: "ada" });
  });

  test.each([
    ["access_denied", "refused on hatch"],
    ["expired_token", "expired before it was approved"],
    ["authorization_pending", "expired before it was approved"],
  ])("stops asking after %s", async (answer, message) => {
    const { hatch, dataDir, open } = setup();
    hatch.answerPolls(answer);

    expect(await open().connect()).toEqual({
      kind: "disconnected",
      error: expect.stringContaining(message),
    });
    expect(existsSync(join(dataDir, "hatch/connection.json"))).toBe(false);
  });

  test("keeps nothing when hatch refuses the key", async () => {
    const { hatch, dataDir, open } = setup();
    hatch.override("POST /computers", refused(409, "another app uses that name"));

    expect(await open().connect()).toEqual({
      kind: "disconnected",
      error: "hatch says: another app uses that name",
    });
    expect(existsSync(join(dataDir, "hatch/id_ed25519"))).toBe(false);
    expect(hatch.sent("DELETE /app")).toHaveLength(1);
  });

  test("never opens an approval page on another origin, and never follows a redirect", async () => {
    const { hatch, open } = setup();
    const app = open();
    hatch.approveAt("https://elsewhere.test");
    expect(await app.api("POST", "/connect", { address: hatch.origin })).toEqual({
      status: 400,
      body: { error: expect.stringContaining("sign in at another address") },
    });

    hatch.override("POST /connect/device", () => Response.redirect(`${hatch.origin}/other`, 307));
    expect(await app.api("POST", "/connect", { address: hatch.origin })).toEqual({
      status: 400,
      body: { error: expect.stringContaining("redirects to another address") },
    });
    expect(hatch.requests.map(({ route }) => route)).not.toContain("POST /other");
    expect(await app.status()).toEqual({ kind: "disconnected", error: null });
  });

  test("refuses an answer that is too large or isn't hatch's", async () => {
    const { hatch, open } = setup();
    const app = open();
    for (const body of [`"${"x".repeat(2 * 1024 * 1024)}"`, "<html>", "{}"]) {
      hatch.override("POST /connect/device", () => new Response(body));
      expect(await app.api("POST", "/connect", { address: hatch.origin })).toEqual({
        status: 400,
        body: { error: expect.stringContaining("didn't answer like a hatch server") },
      });
    }
  });

  test("requires https except on this computer", () => {
    expect(parseHatchAddress(" hatch.example.com/ ")).toBe("https://hatch.example.com");
    expect(parseHatchAddress("https://hatch.example.com:8443/app")).toBe(
      "https://hatch.example.com:8443",
    );
    expect(parseHatchAddress("http://localhost:8080")).toBe("http://localhost:8080");
    for (const address of [
      "http://hatch.example.com",
      "http://localhost.example.com",
      "https://ada:pw@hatch.example.com",
      "file:///etc/passwd",
      "",
    ]) {
      expect(parseHatchAddress(address)).toBeNull();
    }
  });
});

describe("a new machine", () => {
  test("becomes an SSH host that connects only when used", async () => {
    const { hatch, dataDir, knownHosts, ssh, open } = setup();
    hatch.answerWaits(
      { state: "starting" },
      { state: "running", setupStatus: "cloning" },
      { state: "running", setupStatus: "ready" },
    );
    const app = open();
    await app.connect();
    expect((await app.api("GET", "/sizes")).body).toEqual({
      sizes: [{ name: "small", cpu: "2", memory: "4Gi" }],
      defaultSize: "small",
    });

    const repo = "https://github.com/org/app.git";
    expect(await app.create({ name: "api-work", size: "small", repo })).toMatchObject({
      kind: "connected",
      machine: null,
    });
    expect(JSON.parse(hatch.sent("POST /workspaces")[0]?.body ?? "")).toEqual({
      name: "api-work",
      size: "small",
      repo,
      setup: expect.stringMatching(/^set -o pipefail; curl .*install\.sh \| sh$/),
    });
    expect(hatch.sent("GET /workspaces/api-work/wait")).toHaveLength(3);
    expect(await app.hosts()).toMatchObject([
      {
        ssh: {
          label: "api-work",
          target: "api-work@ssh.hatch.test",
          port: 2222,
          identityFile: join(dataDir, "hatch/id_ed25519"),
          connectOnDemand: true,
        },
      },
    ]);
    expect(readFileSync(knownHosts, "utf8")).toBe(`[ssh.hatch.test]:2222 ${HOST_KEY}\n`);
    expect(ssh[0]).toContain("StrictHostKeyChecking=yes");
    expect(ssh[0]).toContain(`UserKnownHostsFile="${knownHosts}"`);
    expect(ssh.slice(1).flat().join(" ")).not.toContain("StrictHostKeyChecking");
  });

  test("says what hatch waits for when its setup fails, and goes on when asked", async () => {
    const { hatch, open } = setup();
    hatch.answerWaits({ state: "running", setupStatus: "clone-failed", blocked: true });
    hatch.sayNext(`cloning failed.\u0007 Link GitHub first ${TOKEN}`);
    const app = open();
    await app.connect();

    expect(await app.create()).toMatchObject({
      machine: {
        kind: "failed",
        name: "api-work",
        message: expect.stringMatching(/^hatch says: cloning failed\. +Link GitHub first/),
      },
    });
    expect(await app.hosts()).toEqual([]);

    hatch.answerWaits({ state: "running", setupStatus: "ready" });
    await app.api("POST", "/machines/retry");
    expect(
      await app.reach((now) => now.kind === "connected" && now.machine === null),
    ).toMatchObject({ kind: "connected" });
    expect(await app.hosts()).toHaveLength(1);
    expect(hatch.sent("POST /workspaces")).toHaveLength(1);
  });

  test("adds a sleeping machine, because the login wakes it", async () => {
    const { hatch, open } = setup();
    hatch.answerWaits({ state: "suspended", blocked: true });
    const app = open();
    await app.connect();

    expect(await app.create()).toMatchObject({ kind: "connected", machine: null });
    expect(await app.hosts()).toHaveLength(1);
  });

  test("shows a failed login, and is finished after a restart", async () => {
    const { host, open } = setup();
    const app = open();
    await app.connect();
    host.answerFacts(sshFailure("dev@ssh.hatch.test: Permission denied (publickey)."));
    expect(await app.create()).toMatchObject({
      machine: { kind: "failed", message: expect.stringContaining("Permission denied") },
    });
    await app.dispose();

    host.answerFacts({
      code: 0,
      stderr: "",
      stdout: "scuttle-host-facts\nLinux\nx86_64\nbox\n0.9.7\n",
    });
    const restarted = open();
    await waitUntil(async () => (await restarted.hosts()).length === 1);
  });

  test("shows hatch's refusal and makes nothing", async () => {
    const { hatch, open } = setup();
    const app = open();
    await app.connect();
    hatch.override("POST /workspaces", refused(400, "you have no quota left"));

    expect(await app.api("POST", "/machines", { name: "api-work" })).toEqual({
      status: 400,
      body: { error: "hatch says: you have no quota left" },
    });
    expect(await app.status()).toMatchObject({ kind: "connected", machine: null });
    expect((await app.api("POST", "/machines", { name: "-oProxyCommand" })).status).toBe(400);
  });
});

describe("the end of a connection", () => {
  test("a 401 asks the user to connect again, and stops calling hatch", async () => {
    const { hatch, open } = setup();
    const app = open();
    await app.connect();
    hatch.override("GET /account", refused(401, "this app isn't connected to hatch any more"));

    expect((await app.api("GET", "/sizes")).status).toBe(400);
    expect(await app.status()).toEqual({ kind: "expired", address: hatch.origin, error: null });
    const calls = hatch.requests.length;
    expect((await app.api("GET", "/sizes")).status).toBe(400);
    expect(hatch.requests).toHaveLength(calls);

    hatch.override("GET /account", null);
    expect(await app.connect()).toMatchObject({ kind: "connected", user: "ada" });
  });

  test.each([
    ["revokes the token", null, null],
    ["takes a 401 as already revoked", refused(401, "gone"), null],
    ["says when hatch must be told", refused(500, "down"), "Account page of http://127.0.0.1"],
  ])("disconnecting forgets the token and key, and %s", async (_, answer, message) => {
    const { hatch, dataDir, open } = setup();
    const app = open();
    await app.connect();

    hatch.override("DELETE /app", answer);
    expect((await app.api("DELETE", "")).body).toEqual({
      kind: "disconnected",
      error: message === null ? null : expect.stringContaining(message),
    });
    expect(hatch.sent("DELETE /app")).toHaveLength(1);
    expect(existsSync(join(dataDir, "hatch/connection.json"))).toBe(false);
    expect(existsSync(join(dataDir, "hatch/id_ed25519"))).toBe(false);
  });
});

describe("the host key", () => {
  const OTHER_KEY =
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIB8eHRwbGhkYFxYVFBMSERAPDg0MCwoJCAcGBQQDAgEA";
  const local = makeLocalRunner(process.env);
  const pin = (path: string, port = 2222) =>
    Effect.runPromise(
      Effect.result(pinHostKey(local, path, { host: "Hatch.test", port, hostKey: HOST_KEY })),
    );
  const fileWith = (text: string) => {
    const path = join(dirs.make("scuttle-known-hosts-"), "known_hosts");
    writeFileSync(path, text);

    return path;
  };

  test("joins the known hosts once, and leaves the other entries alone", async () => {
    const others = `other.test ${OTHER_KEY}\nhatch.test ${OTHER_KEY}\n# no newline`;
    const path = fileWith(others);
    const pinned = `${others}\n[hatch.test]:2222 ${HOST_KEY}\n`;
    for (const _ of [1, 2]) {
      expect((await pin(path))._tag).toBe("Success");
      expect(readFileSync(path, "utf8")).toBe(pinned);
    }

    const hashed = fileWith(`hatch.test ${HOST_KEY}\n`);
    expect((await Effect.runPromise(local("ssh-keygen", ["-H", "-f", hashed]))).code).toBe(0);
    const before = readFileSync(hashed, "utf8");
    expect((await pin(hashed, 22))._tag).toBe("Success");
    expect(readFileSync(hashed, "utf8")).toBe(before);
  });

  test.each([
    `[hatch.test]:2222 ${OTHER_KEY}\n`,
    `[hatch.test]:2222 ${HOST_KEY}\n[hatch.test]:2222 ${OTHER_KEY}\n`,
    `@revoked [hatch.test]:2222 ${HOST_KEY}\n`,
  ])("never replaces another key: %s", async (text) => {
    const path = fileWith(text);
    expect(await pin(path)).toMatchObject({
      _tag: "Failure",
      failure: { detail: expect.stringContaining("has another host key for [hatch.test]:2222") },
    });
    expect(readFileSync(path, "utf8")).toBe(text);
  });

  test("stops the login when the server has another one", async () => {
    const { host, ssh, open } = setup();
    const app = open();
    await app.connect();
    host.answerFacts(sshFailure("Host key verification failed."));

    expect(await app.create()).toMatchObject({
      machine: {
        kind: "failed",
        message: expect.stringContaining("the host key that hatch gives"),
      },
    });
    expect(await app.hosts()).toEqual([]);
    expect(ssh).toHaveLength(1);
  });

  test("is refused unless it is exactly one key", async () => {
    const { hatch, knownHosts, ssh, open } = setup();
    const app = open();
    await app.connect();
    for (const line of [
      "",
      `${HOST_KEY}\n* ${OTHER_KEY}`,
      `${HOST_KEY}\n`,
      `${HOST_KEY} comment`,
      `* ${HOST_KEY}`,
      HOST_KEY.replace("ssh-ed25519", "ssh-rsa"),
      HOST_KEY.replace("ssh-ed25519", "ssh-dss"),
      "ssh-ed25519 AAAA",
    ]) {
      hatch.giveHostKey(line);
      expect((await app.api("GET", "/sizes")).status).toBe(400);
    }
    expect(await app.create()).toMatchObject({ machine: { kind: "failed" } });
    expect(existsSync(knownHosts)).toBe(false);
    expect(ssh).toEqual([]);
  });
});

test("no secret reaches a reply, a log or hatch", async () => {
  const written: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const spies = methods.map((method) =>
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      written.push(args.map(String).join(" "));
    }),
  );
  cleanup.push(() => {
    for (const spy of spies) spy.mockRestore();
  });
  const { hatch, dataDir, open } = setup();
  const app = open();
  await app.connect();
  const privateKey = readFileSync(join(dataDir, "hatch/id_ed25519"), "utf8").split("\n")[2] ?? "";
  expect(privateKey.length).toBeGreaterThan(20);
  hatch.override("POST /workspaces", refused(400, `echo ${TOKEN}`));
  expect((await app.api("POST", "/machines", { name: "api-work" })).body).toEqual({
    error: "hatch says: echo [redacted]",
  });
  hatch.override("POST /workspaces", null);
  await app.create();
  await app.api("DELETE", "");
  hatch.answerPolls("invalid_grant");
  await app.connect();

  const shown = [...app.replies, ...written].join("\n");
  for (const secret of [TOKEN, DEVICE_CODE, privateKey]) expect(shown).not.toContain(secret);
  expect(JSON.stringify(hatch.requests)).not.toContain(privateKey);
});
