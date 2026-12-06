import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runCli } from "../src/cli.ts";
import { type Creds, credsPath } from "../src/creds.ts";
import { type Call, type Harness, json, makeHarness } from "./harness.ts";

const TOKEN = "mt_secret_machine_token_0123456789";
const POLL_SECRET = "poll_secret_0123456789abcdef";

const creds: Creds = {
  server: "https://cloud.test",
  environmentId: "env_abc" as Creds["environmentId"],
  environmentName: "box-1",
  accountLogin: "ada",
  machineToken: TOKEN,
  pairedAt: "2026-12-06T11:00:00.000Z",
};

const saveCreds = (h: Harness, value: Creds = creds) => {
  mkdirSync(join(h.home, ".scuttle"), { recursive: true });
  writeFileSync(credsPath(h.deps), JSON.stringify(value));
};

const pairApi = (pollResults: unknown[]) => {
  const queue = [...pollResults];

  return (call: Call) => {
    if (call.url.endsWith("/pair/start")) {
      return json(200, {
        code: "K7QD-3MXH",
        pollSecret: POLL_SECRET,
        approveUrl: "https://cloud.test/pair?code=K7QD-3MXH",
        expiresAt: "2026-12-06T12:10:00.000Z",
        intervalSeconds: 2,
      });
    }

    if (call.url.endsWith("/pair/poll")) return json(200, queue.shift());
    if (call.url.endsWith("/heartbeat"))
      return json(200, { environmentId: "env_abc", status: "online", nextHeartbeatSeconds: 30 });

    return json(404, { error: "no route" });
  };
};

const approved = {
  status: "approved",
  environmentId: "env_abc",
  environmentName: "box-1",
  machineToken: TOKEN,
  accountLogin: "ada",
};

describe("scuttle pair", () => {
  test("prints the code and approve URL, polls to approval, saves 0600 creds, heartbeats, and never prints the token", async () => {
    const h = makeHarness(pairApi([{ status: "pending", intervalSeconds: 2 }, approved]));
    const code = await runCli(["pair", "--server", "https://cloud.test/"], h.deps);

    expect(code).toBe(0);
    expect(h.out()).toContain("K7QD-3MXH");
    expect(h.out()).toContain("https://cloud.test/pair?code=K7QD-3MXH");
    expect(h.out()).toContain("Settings → Cloud & Account");
    expect(h.out()).toContain('✓ Paired "box-1" as env_abc (account ada)');
    expect(h.out() + h.err()).not.toContain(TOKEN);
    expect(h.out() + h.err()).not.toContain(POLL_SECRET);

    const file = credsPath(h.deps);

    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(h.home, ".scuttle")).mode & 0o777).toBe(0o700);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      server: "https://cloud.test",
      machineToken: TOKEN,
      environmentId: "env_abc",
    });

    const start = h.calls[0];
    const beat = h.calls.at(-1);

    expect(start?.body).toMatchObject({
      name: "box-1",
      hostname: "box-1",
      os: "linux",
      arch: "x64",
      scuttleVersion: "9.9.9",
    });
    expect(beat?.url).toBe("https://cloud.test/v1/environments/env_abc/heartbeat");
    expect(beat?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(h.calls.filter((c) => c.url.endsWith("/pair/poll"))).toHaveLength(2);
  });

  test("refuses to pair again when already paired unless --force", async () => {
    const h = makeHarness(pairApi([approved]));

    saveCreds(h);

    expect(await runCli(["pair", "--server", "https://cloud.test"], h.deps)).toBe(1);
    expect(h.err()).toContain("scuttle unpair");
    expect(h.calls).toHaveLength(0);
    expect(await runCli(["pair", "--force", "--server", "https://cloud.test"], h.deps)).toBe(0);
  });

  test("exits 1 with a clear message when the code expires", async () => {
    const h = makeHarness(pairApi([{ status: "expired" }]));

    expect(await runCli(["pair", "--server", "https://cloud.test"], h.deps)).toBe(1);
    expect(h.err()).toContain("expired");
    expect(existsSync(credsPath(h.deps))).toBe(false);
  });

  test("backs off on 429 and network errors, then completes", async () => {
    const sleeps: number[] = [];
    let polls = 0;
    const api = pairApi([approved]);
    const h = makeHarness(
      (call) => {
        if (!call.url.endsWith("/pair/poll")) return api(call);

        polls += 1;

        if (polls === 1) return json(429, { error: "slow down" });
        if (polls === 2) return new Error("connection reset");

        return api(call);
      },
      { sleep: async (ms) => void sleeps.push(ms) },
    );

    expect(await runCli(["pair", "--server", "https://cloud.test"], h.deps)).toBe(0);
    expect(sleeps).toEqual([2000, 2000, 4000]);
  });

  test("reports an unreachable cloud without a stack trace", async () => {
    const h = makeHarness(() => new Error("Unable to connect"));

    expect(await runCli(["pair", "--server", "http://127.0.0.1:1"], h.deps)).toBe(1);
    expect(h.err()).toContain("cloud unreachable");
    expect(h.err()).not.toContain("    at ");
  });

  test("uses SCUTTLE_CLOUD_URL when --server is absent", async () => {
    const h = makeHarness(pairApi([approved]), { env: { SCUTTLE_CLOUD_URL: "https://self.test" } });

    await runCli(["pair"], h.deps);

    expect(h.calls[0]?.url).toBe("https://self.test/v1/environments/pair/start");
  });
});

describe("scuttle status", () => {
  test("reports Online when the heartbeat succeeds", async () => {
    const h = makeHarness(pairApi([]));

    saveCreds(h);

    expect(await runCli(["status"], h.deps)).toBe(0);
    expect(h.out()).toContain("Online");
    expect(h.out()).toContain("ada");
    expect(h.out()).toContain("env_abc");
    expect(h.out() + h.err()).not.toContain(TOKEN);
  });

  test("says the token was revoked on 401", async () => {
    const h = makeHarness(() => json(401, { error: "bad token" }));

    saveCreds(h);

    expect(await runCli(["status"], h.deps)).toBe(1);
    expect(h.err()).toContain("token revoked");
  });

  test("says the cloud is unreachable on a network error", async () => {
    const h = makeHarness(() => new Error("offline"));

    saveCreds(h);

    expect(await runCli(["status"], h.deps)).toBe(1);
    expect(h.err()).toContain("cloud unreachable");
  });

  test("exits 1 when not paired", async () => {
    const h = makeHarness(pairApi([]));

    expect(await runCli(["status"], h.deps)).toBe(1);
    expect(h.err()).toContain("Not paired");
  });
});

describe("scuttle unpair", () => {
  test("sends DELETE with the bearer token and removes the creds", async () => {
    const h = makeHarness(() => json(204));

    saveCreds(h);

    expect(await runCli(["unpair"], h.deps)).toBe(0);
    expect(h.calls[0]).toMatchObject({
      method: "DELETE",
      url: "https://cloud.test/v1/environments/env_abc",
      authorization: `Bearer ${TOKEN}`,
    });
    expect(existsSync(credsPath(h.deps))).toBe(false);
  });

  test("keeps the creds on a network error unless --force", async () => {
    const h = makeHarness(() => new Error("offline"));

    saveCreds(h);

    expect(await runCli(["unpair"], h.deps)).toBe(1);
    expect(existsSync(credsPath(h.deps))).toBe(true);
    expect(await runCli(["unpair", "--force"], h.deps)).toBe(0);
    expect(existsSync(credsPath(h.deps))).toBe(false);
  });

  test("removes the creds when the cloud already forgot the machine", async () => {
    const h = makeHarness(() => json(401, { error: "revoked" }));

    saveCreds(h);

    expect(await runCli(["unpair"], h.deps)).toBe(0);
    expect(existsSync(credsPath(h.deps))).toBe(false);
  });
});

describe("scuttle connect", () => {
  test("sends one heartbeat with the local server state and stops on 401", async () => {
    const h = makeHarness((call) => {
      if (call.url.endsWith("/api/health")) return json(200, { ok: true });

      return json(401, { error: "revoked" });
    });

    saveCreds(h);

    expect(await runCli(["connect"], h.deps)).toBe(1);
    expect(h.calls.map((c) => c.url)).toEqual([
      "http://127.0.0.1:4310/api/health",
      "https://cloud.test/v1/environments/env_abc/heartbeat",
    ]);
    expect(h.calls[1]?.body).toMatchObject({ localServer: "up", scuttleVersion: "9.9.9" });
    expect(h.err()).toContain("revoked");
  });

  test("reports the local server down, then exits 0 on abort", async () => {
    const h = makeHarness((call) => {
      if (call.url.endsWith("/api/health")) return new Error("refused");

      return json(200, { environmentId: "env_abc", status: "online", nextHeartbeatSeconds: 30 });
    });

    saveCreds(h);
    h.deps.sleep = async () => h.controller.abort();

    expect(await runCli(["connect", "--local-url", "http://127.0.0.1:9"], h.deps)).toBe(0);
    expect(h.calls[1]?.body).toMatchObject({ localServer: "down" });
    expect(h.out()).toContain("Local Scuttle server down");
  });

  test("backs off exponentially while the cloud is unreachable", async () => {
    const sleeps: number[] = [];
    const h = makeHarness(
      (call) => (call.url.endsWith("/api/health") ? json(200) : new Error("offline")),
      {
        sleep: async (ms) => void sleeps.push(ms),
      },
    );

    saveCreds(h);
    h.deps.sleep = async (ms) => {
      sleeps.push(ms);

      if (sleeps.length === 4) h.controller.abort();
    };

    expect(await runCli(["connect"], h.deps)).toBe(0);
    expect(sleeps).toEqual([5000, 10_000, 20_000, 30_000]);
  });
});

describe("scuttle agent", () => {
  test("start spawns a detached connect and writes the pid file; stop kills it", async () => {
    const h = makeHarness(() => json(200));

    saveCreds(h);

    expect(await runCli(["agent", "start", "--local-url", "http://127.0.0.1:9"], h.deps)).toBe(0);
    expect(h.spawned[0]?.command).toEqual([
      "/bin/scuttle",
      "connect",
      "--local-url",
      "http://127.0.0.1:9",
    ]);
    expect(h.spawned[0]?.logFile).toBe(join(h.home, ".scuttle", "agent.log"));
    expect(readFileSync(join(h.home, ".scuttle", "agent.pid"), "utf8").trim()).toBe("4242");
    expect(await runCli(["agent", "status"], h.deps)).toBe(0);
    expect(h.out()).toContain("running (pid 4242)");
    expect(await runCli(["agent", "stop"], h.deps)).toBe(0);
    expect(h.killed).toContainEqual({ pid: 4242, signal: "SIGTERM" });
    expect(existsSync(join(h.home, ".scuttle", "agent.pid"))).toBe(false);
  });

  test("start refuses when not paired", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["agent", "start"], h.deps)).toBe(1);
    expect(h.spawned).toHaveLength(0);
  });
});

describe("help and flags", () => {
  test("--version prints the version", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["--version"], h.deps)).toBe(0);
    expect(h.out().trim()).toBe("9.9.9");
  });

  test("a command --help prints that command's usage", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["pair", "--help"], h.deps)).toBe(0);
    expect(h.out()).toContain("Usage: scuttle pair");
  });

  test("an unknown flag exits 2 with a hint", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["pair", "--bogus"], h.deps)).toBe(2);
    expect(h.err()).toContain("scuttle --help");
  });
});
