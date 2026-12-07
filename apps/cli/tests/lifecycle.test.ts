import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runCli } from "../src/cli.ts";
import { credsPath } from "../src/creds.ts";
import { SYSTEMD_UNIT, systemdUnitPath } from "../src/service/systemd.ts";
import { type Call, failed, json, makeHarness, ok, saveCreds, TOKEN } from "./harness.ts";

const pairApi = (call: Call) => {
  if (call.url.endsWith("/pair/start")) {
    return json(200, {
      code: "K7QD-3MXH",
      pollSecret: "poll_secret_0123456789abcdef",
      approveUrl: "https://cloud.test/pair?code=K7QD-3MXH",
      expiresAt: "2026-12-06T12:10:00.000Z",
      intervalSeconds: 2,
    });
  }

  if (call.url.endsWith("/pair/poll")) {
    return json(200, {
      status: "approved",
      environmentId: "env_abc",
      environmentName: "box-1",
      machineToken: TOKEN,
      accountLogin: "ada",
    });
  }

  if (call.url.endsWith("/heartbeat")) {
    return json(200, { environmentId: "env_abc", status: "online", nextHeartbeatSeconds: 30 });
  }

  return json(204);
};

describe("scuttle pair installs the always-on service", () => {
  test("installs and starts the systemd user service after approval", async () => {
    const h = makeHarness(pairApi, { env: { PATH: "/usr/bin" } });

    expect(await runCli(["pair", "--server", "https://cloud.test"], h.deps)).toBe(0);
    expect(readFileSync(systemdUnitPath(h.deps), "utf8")).toContain(
      'Environment="SCUTTLE_CONNECT_URL=https://cloud.test"',
    );
    expect(h.execs).toContainEqual(["systemctl", "--user", "restart", SYSTEMD_UNIT]);
    expect(h.out()).toContain("✓ Background service running.");
    expect(h.out() + h.err()).not.toContain(TOKEN);
  });

  test("--no-service saves the pairing without touching systemd", async () => {
    const h = makeHarness(pairApi);

    expect(await runCli(["pair", "--server", "https://cloud.test", "--no-service"], h.deps)).toBe(
      0,
    );
    expect(existsSync(credsPath(h.deps))).toBe(true);
    expect(existsSync(systemdUnitPath(h.deps))).toBe(false);
    expect(h.execs).toEqual([]);
    expect(h.out()).toContain("Run `scuttle service install` to stay online.");
  });

  test("still succeeds when the service cannot start, and says how to start it", async () => {
    const h = makeHarness(pairApi);

    h.setExec(() => failed("System has not been booted with systemd as init system (PID 1)."));

    expect(await runCli(["pair", "--server", "https://cloud.test"], h.deps)).toBe(0);
    expect(existsSync(credsPath(h.deps))).toBe(true);
    expect(h.err()).toContain("Could not start the background service");
    expect(h.err()).toContain("scuttle service run");
  });

  test("still succeeds when the service definition cannot be written", async () => {
    const h = makeHarness(pairApi);

    writeFileSync(join(h.home, ".config"), "not a directory");

    expect(await runCli(["pair", "--server", "https://cloud.test"], h.deps)).toBe(0);
    expect(existsSync(credsPath(h.deps))).toBe(true);
    expect(h.err()).toContain("Could not write the background service");
    expect(h.err()).toContain("`scuttle service install`");
    expect(h.execs).toEqual([]);
  });

  test("tells Windows users to keep `scuttle service run` open", async () => {
    const h = makeHarness(pairApi, { platform: "win32" });

    expect(await runCli(["pair", "--server", "https://cloud.test"], h.deps)).toBe(0);
    expect(h.execs).toEqual([]);
    expect(h.err()).toContain("not supported on win32");
  });
});

describe("scuttle unpair removes the service", () => {
  test("stops and deletes the unit before deleting the credentials", async () => {
    const h = makeHarness(() => json(204));
    const credsWhenDisabled: boolean[] = [];

    saveCreds(h);
    await runCli(["service", "install"], h.deps);
    h.setExec((cmd) => {
      if (cmd.includes("disable")) credsWhenDisabled.push(existsSync(credsPath(h.deps)));

      return ok();
    });

    expect(await runCli(["unpair"], h.deps)).toBe(0);
    expect(credsWhenDisabled).toEqual([true]);
    expect(existsSync(systemdUnitPath(h.deps))).toBe(false);
    expect(existsSync(credsPath(h.deps))).toBe(false);
    expect(h.out()).toContain("✓ Removed the background service");
  });

  test("keeps the service and credentials when Connect cannot be told", async () => {
    const h = makeHarness(() => new Error("offline"));

    saveCreds(h);
    await runCli(["service", "install"], h.deps);

    expect(await runCli(["unpair"], h.deps)).toBe(1);
    expect(existsSync(systemdUnitPath(h.deps))).toBe(true);
    expect(existsSync(credsPath(h.deps))).toBe(true);
  });

  test("removes a leftover service even when no pairing is saved", async () => {
    const h = makeHarness(() => json(204));

    saveCreds(h);
    await runCli(["service", "install"], h.deps);
    rmSync(credsPath(h.deps));

    expect(await runCli(["unpair"], h.deps)).toBe(0);
    expect(existsSync(systemdUnitPath(h.deps))).toBe(false);
    expect(h.out()).not.toContain("Nothing to remove");
  });
});

describe("scuttle status shows the service", () => {
  test("reports running next to the pairing", async () => {
    const h = makeHarness(pairApi);

    saveCreds(h);
    await runCli(["service", "install"], h.deps);
    h.setExec(() => ok("active\n"));

    expect(await runCli(["status"], h.deps)).toBe(0);
    expect(h.out()).toContain("Service:      running\n");
    expect(h.out()).toContain("Status:       Online");
    expect(h.err()).not.toContain("The background service is not running");
  });

  test("warns that nothing keeps the machine online when the service is not running", async () => {
    const h = makeHarness(pairApi);

    saveCreds(h);

    expect(await runCli(["status"], h.deps)).toBe(0);
    expect(h.out()).toContain("Status:       Online");
    expect(h.err()).toContain("The background service is not running");
    expect(h.err()).toContain("scuttle service install");
  });

  test("reports not installed without running systemctl", async () => {
    const h = makeHarness(pairApi);

    saveCreds(h);

    expect(await runCli(["status"], h.deps)).toBe(0);
    expect(h.out()).toContain("Service:      not installed\n");
    expect(h.execs).toEqual([]);
  });
});

describe("scuttle service", () => {
  test("install refuses without a pairing", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["service", "install"], h.deps)).toBe(1);
    expect(h.err()).toContain("Not paired.");
    expect(h.execs).toEqual([]);
  });

  test("restart asks for an install first when none exists", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["service", "restart"], h.deps)).toBe(1);
    expect(h.err()).toContain("Run `scuttle service install`.");
  });

  test("restart restarts the installed unit", async () => {
    const h = makeHarness(() => json(200));

    saveCreds(h);
    await runCli(["service", "install"], h.deps);
    h.execs.length = 0;

    expect(await runCli(["service", "restart"], h.deps)).toBe(0);
    expect(h.execs).toEqual([["systemctl", "--user", "restart", SYSTEMD_UNIT]]);
  });

  test("an unknown action prints the usage", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["service", "bogus"], h.deps)).toBe(2);
    expect(h.err()).toContain("Usage: scuttle service");
  });
});
