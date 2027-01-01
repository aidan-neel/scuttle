import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import type { BotsMcpDiscovery } from "@scuttle/contracts";
import { botsMcpPaths, readBotsMcpDiscovery, readBotsMcpToken } from "@scuttle/server/botsMcp";

import { scuttleHome } from "./creds.ts";
import type { CliDeps } from "./deps.ts";

const DESKTOP_IDENTIFIERS = ["dev.scuttle.app", "dev.scuttle.app.dev"];
const LEGACY_DESKTOP_FOLDERS = ["stable", "canary"];
const WSL_DESKTOP_FOLDERS = ["scuttle", "scuttle-dev"];

export interface McpDataDir {
  dataDir: string;
  discovery: BotsMcpDiscovery | null;
}

export interface McpConnection {
  url: string;
  token: string;
}

export const NOT_RUNNING =
  "Scuttle is not running. Open the Scuttle app or run `scuttle serve`, then try again.";

export function explicitDataDir(deps: CliDeps, flag: string | undefined): string | null {
  if (flag) return flag;

  if (deps.env.SCUTTLE_DATA_DIR) return deps.env.SCUTTLE_DATA_DIR;

  return deps.env.SCUTTLE_DB_PATH ? dirname(deps.env.SCUTTLE_DB_PATH) : null;
}

export function candidateDataDirs(deps: CliDeps): string[] {
  const desktopRoot = desktopDataRoot(deps);
  const desktop = DESKTOP_IDENTIFIERS.flatMap((id) => {
    const dir = join(desktopRoot, id);

    return [dir, ...LEGACY_DESKTOP_FOLDERS.map((folder) => join(dir, folder))];
  });
  const wsl =
    deps.platform === "linux"
      ? WSL_DESKTOP_FOLDERS.map((folder) => join(deps.homeDir, ".local", "share", folder))
      : [];

  return [...new Set([scuttleHome(deps), ...desktop, ...wsl, join(deps.cwd, ".scuttle")])];
}

function desktopDataRoot(deps: CliDeps): string {
  if (deps.platform === "darwin") return join(deps.homeDir, "Library", "Application Support");

  if (deps.platform === "win32") {
    return deps.env.LOCALAPPDATA || join(deps.homeDir, "AppData", "Local");
  }

  return deps.env.XDG_DATA_HOME || join(deps.homeDir, ".local", "share");
}

/** Every running server this user started, newest first. */
export function runningServers(deps: CliDeps) {
  const explicit = explicitDataDir(deps, undefined);
  const dataDirs = new Set([...(explicit === null ? [] : [explicit]), ...candidateDataDirs(deps)]);

  return [...dataDirs]
    .flatMap((dataDir) => {
      const discovery = readQuietly(dataDir);

      return discovery !== null && isRunning(deps, discovery) ? [{ dataDir, discovery }] : [];
    })
    .sort((a, b) => b.discovery.writtenAt.localeCompare(a.discovery.writtenAt));
}

export function resolveMcpDataDir(deps: CliDeps, flag: string | undefined): McpDataDir | null {
  const explicit = explicitDataDir(deps, flag);

  if (explicit !== null) {
    const discovery = readBotsMcpDiscovery(explicit);

    return { dataDir: explicit, discovery: isRunning(deps, discovery) ? discovery : null };
  }

  const newest = runningServers(deps)[0];

  if (newest !== undefined) return newest;

  const withToken = candidateDataDirs(deps).find((dataDir) =>
    existsSync(botsMcpPaths(dataDir).tokenPath),
  );

  return withToken === undefined ? null : { dataDir: withToken, discovery: null };
}

/** The live endpoint and token, read fresh so a restart or a rotated token is picked up. */
export function connectToBots(deps: CliDeps, flag: string | undefined): McpConnection {
  const discovery = resolveMcpDataDir(deps, flag)?.discovery ?? null;

  if (discovery === null) throw new Error(NOT_RUNNING);

  const token = readBotsMcpToken(discovery.tokenPath);

  if (token === null) {
    throw new Error(
      `No Scuttle MCP token at ${discovery.tokenPath}. Restart Scuttle to create one.`,
    );
  }

  return { url: discovery.url, token };
}

function readQuietly(dataDir: string): BotsMcpDiscovery | null {
  try {
    return readBotsMcpDiscovery(dataDir);
  } catch {
    return null;
  }
}

function isRunning(deps: CliDeps, discovery: BotsMcpDiscovery | null): boolean {
  if (discovery === null) return false;

  try {
    deps.kill(discovery.pid, 0);

    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
