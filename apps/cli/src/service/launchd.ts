import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { removeFile } from "../creds.ts";
import type { CliDeps } from "../deps.ts";
import {
  execFailure,
  type ServiceManager,
  type ServiceSpec,
  type ServiceState,
  writeDefinition,
} from "./model.ts";

export const LAUNCHD_LABEL = "com.usescuttle.connect";

const BOOTSTRAP_RETRY_MS = 1000;

export const launchdPlistPath = (deps: CliDeps): string =>
  join(deps.homeDir, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);

export const launchdLogPath = (deps: CliDeps): string =>
  join(deps.homeDir, "Library", "Logs", "Scuttle", "connect.log");

export function renderLaunchdPlist(spec: ServiceSpec, logPath: string): string {
  const string = (value: string) => `<string>${escapeXml(value)}</string>`;
  const env = Object.entries(spec.env).flatMap(([key, value]) => [
    `    <key>${escapeXml(key)}</key>`,
    `    ${string(value)}`,
  ]);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  ${string(LAUNCHD_LABEL)}`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...spec.argv.map((arg) => `    ${string(arg)}`),
    "  </array>",
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    ...env,
    "  </dict>",
    "  <key>WorkingDirectory</key>",
    `  ${string(spec.workingDirectory)}`,
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>ThrottleInterval</key>",
    "  <integer>5</integer>",
    "  <key>ProcessType</key>",
    "  <string>Background</string>",
    "  <key>StandardOutPath</key>",
    `  ${string(logPath)}`,
    "  <key>StandardErrorPath</key>",
    `  ${string(logPath)}`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

const XML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const escapeXml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);

export function launchdManager(deps: CliDeps): ServiceManager {
  const path = launchdPlistPath(deps);
  const logPath = launchdLogPath(deps);
  const domain = `gui/${deps.uid}`;
  const target = `${domain}/${LAUNCHD_LABEL}`;
  const launchctl = (...args: string[]) => deps.exec(["launchctl", ...args]);

  const bootstrap = async () => {
    const first = await launchctl("bootstrap", domain, path);

    if (first.code === 0) return first;

    await deps.sleep(BOOTSTRAP_RETRY_MS, deps.signal);

    return launchctl("bootstrap", domain, path);
  };

  return {
    definitionPath: path,
    logs: `tail -f "${logPath}"`,

    async install(spec) {
      mkdirSync(dirname(logPath), { recursive: true });
      writeDefinition(path, renderLaunchdPlist(spec, logPath));
      await launchctl("bootout", target);

      const loaded = await bootstrap();

      if (loaded.code !== 0) {
        return {
          kind: "not-started",
          reason: execFailure(loaded),
          notes: [],
          hint: `The agent is saved at ${path} and starts at your next login. To start it now, run \`launchctl bootstrap ${domain} "${path}"\` from a logged-in session.`,
        };
      }

      await launchctl("kickstart", target);

      return { kind: "running", notes: [] };
    },

    async uninstall() {
      if (!existsSync(path)) return { kind: "not-installed" };

      await launchctl("bootout", target);
      removeFile(path);

      return { kind: "removed", stopFailure: null };
    },

    async status(): Promise<ServiceState> {
      if (!existsSync(path)) return { kind: "not-installed" };

      const result = await launchctl("print", target);

      if (result.code !== 0) return { kind: "stopped", detail: "not loaded" };

      const state = /^\s*state = (\S+)/m.exec(result.stdout)?.[1] ?? "unknown";

      return state === "running" ? { kind: "running" } : { kind: "stopped", detail: state };
    },

    async restart() {
      if (!existsSync(path)) return { kind: "not-installed" };

      const kicked = await launchctl("kickstart", "-k", target);

      if (kicked.code === 0) return { kind: "restarted" };

      const loaded = await bootstrap();

      return loaded.code === 0
        ? { kind: "restarted" }
        : { kind: "failed", reason: execFailure(loaded) };
    },
  };
}
