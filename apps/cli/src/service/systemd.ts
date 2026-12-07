import { existsSync } from "node:fs";
import { join } from "node:path";

import { removeFile } from "../creds.ts";
import type { CliDeps } from "../deps.ts";
import {
  execFailure,
  type InstallOutcome,
  type ServiceManager,
  type ServiceSpec,
  type ServiceState,
  writeDefinition,
} from "./model.ts";

export const SYSTEMD_UNIT = "scuttle-connect.service";

export const systemdUnitPath = (deps: CliDeps): string =>
  join(deps.env.XDG_CONFIG_HOME || join(deps.homeDir, ".config"), "systemd", "user", SYSTEMD_UNIT);

export function renderSystemdUnit(spec: ServiceSpec): string {
  const environment = Object.entries(spec.env).map(
    ([key, value]) => `Environment=${quote(`${key}=${value}`)}`,
  );

  return [
    "[Unit]",
    "Description=Scuttle Connect: keeps this machine online and serves Scuttle",
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    "Type=exec",
    `ExecStart=${spec.argv.map((arg) => quote(arg.replaceAll("$", () => "$$"))).join(" ")}`,
    `WorkingDirectory=${spec.workingDirectory.replaceAll("%", "%%")}`,
    ...environment,
    "Restart=always",
    "RestartSec=3",
    "TimeoutStopSec=20",
    "StandardOutput=journal",
    "StandardError=journal",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

const quote = (value: string): string =>
  `"${value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("%", "%%")}"`;

export function systemdManager(deps: CliDeps): ServiceManager {
  const path = systemdUnitPath(deps);
  const systemctl = (...args: string[]) => deps.exec(["systemctl", "--user", ...args]);

  const notStarted = (reason: string, notes: readonly string[]): InstallOutcome => ({
    kind: "not-started",
    reason,
    notes,
    hint: `The unit is saved at ${path}. Run \`systemctl --user enable --now ${SYSTEMD_UNIT}\` from a login session, or keep \`scuttle service run\` open in a terminal.`,
  });

  return {
    definitionPath: path,
    logs: `journalctl --user -u ${SYSTEMD_UNIT} -f`,

    async install(spec) {
      writeDefinition(path, renderSystemdUnit(spec));

      const notes = await ensureLinger(deps);

      for (const args of [["daemon-reload"], ["enable", SYSTEMD_UNIT], ["restart", SYSTEMD_UNIT]]) {
        const result = await systemctl(...args);

        if (result.code !== 0) return notStarted(execFailure(result), notes);
      }

      return { kind: "running", notes };
    },

    async uninstall() {
      if (!existsSync(path)) return { kind: "not-installed" };

      const stopped = await systemctl("disable", "--now", SYSTEMD_UNIT);

      removeFile(path);
      await systemctl("daemon-reload");

      if (stopped.code === 0) return { kind: "removed", stopFailure: null };

      const stopHint = `Stop it with \`systemctl --user stop ${SYSTEMD_UNIT}\`.`;

      return { kind: "removed", stopFailure: `${execFailure(stopped)}. ${stopHint}` };
    },

    async status(): Promise<ServiceState> {
      if (!existsSync(path)) return { kind: "not-installed" };

      const result = await systemctl("is-active", SYSTEMD_UNIT);
      const state = result.stdout.trim();

      if (state === "active" || state === "reloading") return { kind: "running" };

      if (state === "") return { kind: "unknown", detail: execFailure(result) };

      return { kind: "stopped", detail: state };
    },

    async restart() {
      if (!existsSync(path)) return { kind: "not-installed" };

      const result = await systemctl("restart", SYSTEMD_UNIT);

      return result.code === 0
        ? { kind: "restarted" }
        : { kind: "failed", reason: execFailure(result) };
    },
  };
}

async function ensureLinger(deps: CliDeps): Promise<readonly string[]> {
  const shown = await deps.exec([
    "loginctl",
    "show-user",
    deps.username,
    "--property=Linger",
    "--value",
  ]);

  if (shown.code === 0 && shown.stdout.trim() === "yes") return [];

  const enabled = await deps.exec(["loginctl", "enable-linger", deps.username]);

  if (enabled.code === 0) {
    return ["Enabled lingering, so Scuttle starts at boot and keeps running after you log out."];
  }

  return [
    `To start Scuttle at boot and keep it running after you log out, run: sudo loginctl enable-linger ${deps.username}`,
  ];
}
