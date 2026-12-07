import { resolve } from "node:path";

import { DEFAULT_CLOUD_URL } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";

import type { Creds } from "../creds.ts";
import type { CliDeps } from "../deps.ts";
import { normalizeServer } from "../http.ts";
import { launchdManager } from "./launchd.ts";
import { SERVICE_RUN_ARGS, type ServiceManager, type ServiceSpec } from "./model.ts";
import { systemdManager } from "./systemd.ts";

const MANAGERS: Readonly<Record<string, (deps: CliDeps) => ServiceManager>> = {
  linux: systemdManager,
  darwin: launchdManager,
};

export const serviceManager = (deps: CliDeps): ServiceManager | null =>
  MANAGERS[deps.platform]?.(deps) ?? null;

/**
 * The service runs this same executable. PATH is carried over because systemd and launchd
 * start services with a minimal PATH, and the local server shells out to git and agent CLIs.
 */
export function serviceSpec(deps: CliDeps, creds: Creds): ServiceSpec {
  const customServer =
    creds.server === normalizeServer(DEFAULT_CLOUD_URL) ? undefined : creds.server;

  return {
    argv: [...deps.selfCommand, ...SERVICE_RUN_ARGS],
    env: omitUndefined({
      PATH: deps.env.PATH || undefined,
      SCUTTLE_HOME: deps.env.SCUTTLE_HOME ? resolve(deps.cwd, deps.env.SCUTTLE_HOME) : undefined,
      SCUTTLE_CONNECT_URL: customServer,
    }),
    workingDirectory: deps.homeDir,
  };
}
