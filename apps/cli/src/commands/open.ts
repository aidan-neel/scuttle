import { readServerToken } from "@scuttle/server/serverToken";

import { type CliDeps, say, warn } from "../deps.ts";
import { signInLink } from "../localServer.ts";
import { NOT_RUNNING, resolveMcpDataDir } from "../mcpDiscovery.ts";

export async function openCommand(
  deps: CliDeps,
  options: { dataDir?: string | undefined },
): Promise<number> {
  const running = resolveMcpDataDir(deps, options.dataDir);

  if (!running?.discovery) {
    warn(deps, NOT_RUNNING);

    return 1;
  }

  const baseUrl = new URL(running.discovery.url).origin;
  const token = readServerToken(running.dataDir);
  const link = token === null ? null : await signInLink(deps, baseUrl, token);

  if (link === null) {
    warn(deps, `Could not sign in to Scuttle at ${baseUrl}. Restart Scuttle, then try again.`);

    return 1;
  }

  say(deps, link);
  say(deps, "The link works once, for 5 minutes.");

  if (!(await deps.openUrl(link))) warn(deps, "Could not open a browser. Open the link yourself.");

  return 0;
}
