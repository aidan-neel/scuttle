import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { runCli } from "../src/cli.ts";
import { LAUNCHD_LABEL, launchdPlistPath, renderLaunchdPlist } from "../src/service/launchd.ts";
import { serviceSpec } from "../src/service/manager.ts";
import { renderSystemdUnit, SYSTEMD_UNIT, systemdUnitPath } from "../src/service/systemd.ts";
import { creds, failed, json, makeHarness, ok, saveCreds } from "./harness.ts";

const DEFAULT_SERVER = { ...creds, server: "https://api.usescuttle.com" };

const linux = (overrides = {}) =>
  makeHarness(() => json(200), { env: { PATH: "/usr/bin" }, ...overrides });

const darwin = () =>
  makeHarness(() => json(200), { platform: "darwin", env: { PATH: "/usr/bin" } });

describe("service spec", () => {
  test("runs this executable with `service run` and forwards a custom Connect URL", () => {
    const h = linux({ env: { PATH: "/opt/bin:/usr/bin", SCUTTLE_HOME: "/data/scuttle" } });

    expect(serviceSpec(h.deps, creds)).toEqual({
      argv: ["/bin/scuttle", "service", "run"],
      env: {
        PATH: "/opt/bin:/usr/bin",
        SCUTTLE_HOME: resolve("/data/scuttle"),
        SCUTTLE_CONNECT_URL: "https://cloud.test",
      },
      workingDirectory: h.home,
    });
  });

  test("keeps the bun interpreter and script path for a `bun src/main.ts` dev run", () => {
    const h = linux({
      selfCommand: ["/home/ada/.bun/bin/bun", "/src/scuttle/apps/cli/src/main.ts"],
    });

    expect(serviceSpec(h.deps, DEFAULT_SERVER)).toMatchObject({
      argv: ["/home/ada/.bun/bin/bun", "/src/scuttle/apps/cli/src/main.ts", "service", "run"],
      env: { PATH: "/usr/bin" },
    });
  });

  test("stores SCUTTLE_HOME as an absolute path so the service finds the same state", () => {
    const h = linux({ env: { SCUTTLE_HOME: "state" }, cwd: "/work/project" });

    expect(serviceSpec(h.deps, DEFAULT_SERVER).env).toEqual({
      SCUTTLE_HOME: resolve("/work/project/state"),
    });
  });
});

describe("systemd user service", () => {
  test("renders an always-restarting unit that starts with the user manager", () => {
    const unit = renderSystemdUnit({
      argv: ["/opt/My Apps/scuttle", "service", "run"],
      env: { PATH: "/usr/bin", SCUTTLE_CONNECT_URL: "https://connect.test/a%20b" },
      workingDirectory: "/home/ada",
    });

    expect(unit).toContain('ExecStart="/opt/My Apps/scuttle" "service" "run"');
    expect(unit).toContain('Environment="PATH=/usr/bin"');
    expect(unit).toContain('Environment="SCUTTLE_CONNECT_URL=https://connect.test/a%%20b"');
    expect(unit).toContain("WorkingDirectory=/home/ada");

    for (const line of [
      "Type=exec",
      "Restart=always",
      "RestartSec=3",
      "StartLimitIntervalSec=0",
      "StandardOutput=journal",
      "WantedBy=default.target",
    ]) {
      expect(unit).toContain(`${line}\n`);
    }
  });

  test("escapes quotes, backslashes, and $ in ExecStart arguments", () => {
    const unit = renderSystemdUnit({
      argv: ['/x/"q"\\b$HOME'],
      env: {},
      workingDirectory: "/",
    });

    expect(unit).toContain('ExecStart="/x/\\"q\\"\\\\b$$HOME"\n');
  });

  test("install writes the unit, enables and restarts it, and enables lingering", async () => {
    const h = linux();

    saveCreds(h);
    h.setExec((cmd) => (cmd.includes("show-user") ? ok("no\n") : ok()));

    expect(await runCli(["service", "install"], h.deps)).toBe(0);
    expect(h.execs).toEqual([
      ["loginctl", "show-user", "ada", "--property=Linger", "--value"],
      ["loginctl", "enable-linger", "ada"],
      ["systemctl", "--user", "daemon-reload"],
      ["systemctl", "--user", "enable", SYSTEMD_UNIT],
      ["systemctl", "--user", "restart", SYSTEMD_UNIT],
    ]);

    const path = join(h.home, ".config", "systemd", "user", "scuttle-connect.service");

    expect(systemdUnitPath(h.deps)).toBe(path);
    expect(readFileSync(path, "utf8")).toContain('ExecStart="/bin/scuttle" "service" "run"');
    expect(h.out()).toContain("✓ Background service running.");
    expect(h.out()).toContain("Enabled lingering");
  });

  test("skips enable-linger when lingering is already on", async () => {
    const h = linux();

    saveCreds(h);
    h.setExec((cmd) => (cmd.includes("show-user") ? ok("yes\n") : ok()));

    expect(await runCli(["service", "install"], h.deps)).toBe(0);
    expect(h.execs.some((cmd) => cmd.includes("enable-linger"))).toBe(false);
  });

  test("prints a one-line sudo hint when enable-linger needs privileges", async () => {
    const h = linux();

    saveCreds(h);
    h.setExec((cmd) => (cmd[0] === "loginctl" ? failed("Access denied") : ok()));

    expect(await runCli(["service", "install"], h.deps)).toBe(0);
    expect(h.out()).toContain("run: sudo loginctl enable-linger ada\n");
  });

  test("keeps the unit and explains how to start it when there is no systemd user bus", async () => {
    const h = linux();

    saveCreds(h);
    h.setExec(() => failed("Failed to connect to bus: No medium found"));

    expect(await runCli(["service", "install"], h.deps)).toBe(1);
    expect(existsSync(systemdUnitPath(h.deps))).toBe(true);
    expect(h.execs.filter((cmd) => cmd[0] === "systemctl")).toEqual([
      ["systemctl", "--user", "daemon-reload"],
    ]);
    expect(h.out()).toContain("sudo loginctl enable-linger ada");
    expect(h.err()).toContain("Failed to connect to bus: No medium found");
    expect(h.err()).toContain(`systemctl --user enable --now ${SYSTEMD_UNIT}`);
  });

  test("status maps systemctl is-active to running, stopped, and unknown", async () => {
    const h = linux();

    saveCreds(h);
    expect(await runCli(["service", "status"], h.deps)).toBe(1);
    expect(h.out()).toContain("Service:      not installed");
    expect(h.execs).toEqual([]);

    await runCli(["service", "install"], h.deps);

    for (const [reply, expected] of [
      [ok("active\n"), "running"],
      [{ code: 3, stdout: "failed\n", stderr: "" }, "stopped (failed)"],
      [failed("Failed to connect to bus"), "unknown (Failed to connect to bus)"],
    ] as const) {
      const before = h.out().length;

      h.setExec(() => reply);
      await runCli(["service", "status"], h.deps);
      expect(h.out().slice(before)).toContain(`Service:      ${expected}\n`);
    }
  });

  test("uninstall disables the unit, deletes it, and reloads systemd", async () => {
    const h = linux();

    saveCreds(h);
    await runCli(["service", "install"], h.deps);
    h.execs.length = 0;

    expect(await runCli(["service", "uninstall"], h.deps)).toBe(0);
    expect(h.execs).toEqual([
      ["systemctl", "--user", "disable", "--now", SYSTEMD_UNIT],
      ["systemctl", "--user", "daemon-reload"],
    ]);
    expect(existsSync(systemdUnitPath(h.deps))).toBe(false);
    expect(await runCli(["service", "uninstall"], h.deps)).toBe(0);
    expect(h.out()).toContain("The background service is not installed.");
  });

  test("uninstall warns when the unit could not be stopped", async () => {
    const h = linux();

    saveCreds(h);
    await runCli(["service", "install"], h.deps);
    h.setExec((cmd) => (cmd.includes("disable") ? failed("Failed to connect to bus") : ok()));

    expect(await runCli(["service", "uninstall"], h.deps)).toBe(0);
    expect(existsSync(systemdUnitPath(h.deps))).toBe(false);
    expect(h.err()).toContain("It may still be running: Failed to connect to bus.");
    expect(h.err()).toContain(`systemctl --user stop ${SYSTEMD_UNIT}`);
  });
});

describe("launchd agent", () => {
  test("renders a kept-alive background agent that logs to ~/Library/Logs/Scuttle", () => {
    const plist = renderLaunchdPlist(
      {
        argv: ["/usr/local/bin/scuttle", "service", "run"],
        env: { PATH: "/a&b" },
        workingDirectory: "/Users/ada",
      },
      "/Users/ada/Library/Logs/Scuttle/connect.log",
    );

    expect(plist).toContain(`<string>${LAUNCHD_LABEL}</string>`);
    expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
    expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
    expect(plist).toContain("<key>ThrottleInterval</key>\n  <integer>5</integer>");
    expect(plist).toContain("<key>ProcessType</key>\n  <string>Background</string>");
    expect(plist).toContain(
      "<string>/usr/local/bin/scuttle</string>\n    <string>service</string>",
    );
    expect(plist).toContain("<key>PATH</key>\n    <string>/a&amp;b</string>");
    expect(plist).toContain("<string>/Users/ada/Library/Logs/Scuttle/connect.log</string>");
  });

  test("install boots out the old agent, bootstraps the plist, and kickstarts it", async () => {
    const h = darwin();

    saveCreds(h);

    expect(await runCli(["service", "install"], h.deps)).toBe(0);

    const plist = launchdPlistPath(h.deps);

    expect(plist).toBe(join(h.home, "Library", "LaunchAgents", "com.usescuttle.connect.plist"));
    expect(h.execs).toEqual([
      ["launchctl", "bootout", `gui/501/${LAUNCHD_LABEL}`],
      ["launchctl", "bootstrap", "gui/501", plist],
      ["launchctl", "kickstart", `gui/501/${LAUNCHD_LABEL}`],
    ]);
    expect(existsSync(join(h.home, "Library", "Logs", "Scuttle"))).toBe(true);
    expect(readFileSync(plist, "utf8")).toContain("<string>/bin/scuttle</string>");
  });

  test("retries a bootstrap that races the bootout, then reports a failure with a hint", async () => {
    const h = darwin();

    saveCreds(h);
    h.setExec((cmd) =>
      cmd[1] === "bootstrap" ? failed("Bootstrap failed: 5: Input/output error") : ok(),
    );

    expect(await runCli(["service", "install"], h.deps)).toBe(1);
    expect(h.execs.filter((cmd) => cmd[1] === "bootstrap")).toHaveLength(2);
    expect(h.err()).toContain("Bootstrap failed: 5: Input/output error");
    expect(h.err()).toContain("starts at your next login");
  });

  test("status reads the state from launchctl print", async () => {
    const h = darwin();

    saveCreds(h);
    await runCli(["service", "install"], h.deps);
    h.setExec(() => ok("com.usescuttle.connect = {\n\tactive count = 1\n\tstate = running\n}"));

    expect(await runCli(["service", "status"], h.deps)).toBe(0);
    expect(h.out()).toContain("Service:      running");

    h.setExec(() => failed("Could not find service"));
    expect(await runCli(["service", "status"], h.deps)).toBe(1);
    expect(h.out()).toContain("Service:      stopped (not loaded)");
  });

  test("uninstall boots out the agent and deletes the plist", async () => {
    const h = darwin();

    saveCreds(h);
    await runCli(["service", "install"], h.deps);
    h.execs.length = 0;

    expect(await runCli(["service", "uninstall"], h.deps)).toBe(0);
    expect(h.execs).toEqual([["launchctl", "bootout", `gui/501/${LAUNCHD_LABEL}`]]);
    expect(existsSync(launchdPlistPath(h.deps))).toBe(false);
  });
});
