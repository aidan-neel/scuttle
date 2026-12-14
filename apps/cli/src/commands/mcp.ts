import { BOTS_MCP_PATH } from "@scuttle/contracts";
import { botsMcpPaths, readBotsMcpToken, rotateBotsMcpToken } from "@scuttle/server/botsMcp";
import { runStdioBridge } from "@scuttle/server/stdioBridge";

import { type CliDeps, say, warn } from "../deps.ts";
import { connectToBots, NOT_RUNNING, resolveMcpDataDir } from "../mcpDiscovery.ts";

const SERVER_NAME = "scuttleheads";

const UNAUTHORIZED =
  "Scuttle refused the Scuttleheads token. Restart Scuttle, or run `scuttle mcp rotate-token` with the same --data-dir.";

export async function mcpCommand(
  deps: CliDeps,
  action: string | undefined,
  options: { dataDir?: string | undefined },
): Promise<number> {
  try {
    if (action === undefined) return await bridge(deps, options.dataDir);

    if (action === "config") return config(deps, options.dataDir);

    if (action === "rotate-token") return rotate(deps, options.dataDir);
  } catch (error) {
    warn(deps, error instanceof Error ? error.message : String(error));

    return 1;
  }

  warn(deps, "Usage: scuttle mcp [config|rotate-token] [--data-dir DIR]");

  return 2;
}

async function bridge(deps: CliDeps, dataDir: string | undefined): Promise<number> {
  if (!resolveMcpDataDir(deps, dataDir)?.discovery) {
    warn(deps, `${NOT_RUNNING} This bridge keeps running and connects once Scuttle is up.`);
  }

  const fetchImpl = async (_endpoint: string, init?: RequestInit): Promise<Response> => {
    const target = connectToBots(deps, dataDir);
    const headers = new Headers(init?.headers);

    headers.set("authorization", `Bearer ${target.token}`);

    const response = await deps.fetch(target.url, { ...init, headers });

    if (response.status === 401) throw new Error(UNAUTHORIZED);

    return response;
  };
  const stopped = new Promise<void>((resolve) => {
    if (deps.signal.aborted) resolve();

    deps.signal.addEventListener("abort", () => resolve(), { once: true });
  });

  await Promise.race([
    runStdioBridge({
      endpoint: BOTS_MCP_PATH,
      input: deps.stdin,
      output: { write: deps.stdout },
      fetchImpl,
    }),
    stopped,
  ]);

  return 0;
}

function config(deps: CliDeps, dataDirFlag: string | undefined): number {
  const resolved = resolveMcpDataDir(deps, dataDirFlag);

  if (resolved === null) {
    warn(deps, `${NOT_RUNNING} Scuttle writes its Scuttleheads MCP settings on start.`);

    return 1;
  }

  const { dataDir, discovery } = resolved;
  const { tokenPath } = botsMcpPaths(dataDir);
  const token = readBotsMcpToken(tokenPath);
  const args = dataDirFlag ? ["mcp", "--data-dir", dataDirFlag] : ["mcp"];
  const stdio = { mcpServers: { [SERVER_NAME]: { command: "scuttle", args } } };

  say(deps, "Scuttleheads MCP server");
  say(deps, `  Data dir:   ${dataDir}`);
  say(
    deps,
    `  Endpoint:   ${discovery ? `${discovery.url} (pid ${discovery.pid})` : "not running"}`,
  );
  say(deps, `  Token file: ${tokenPath}`);
  say(deps);
  say(deps, "Recommended: stdio. `scuttle mcp` finds the running Scuttle and its token itself.");
  say(deps);
  say(deps, "T3 Code, Cursor, and other JSON configs:");
  say(deps, JSON.stringify(stdio, null, 2));
  say(deps);
  say(deps, "Claude Code:");
  say(deps, `  claude mcp add ${SERVER_NAME} -- scuttle ${args.join(" ")}`);
  say(deps);
  say(deps, "Codex (~/.codex/config.toml):");
  say(deps, `  [mcp_servers.${SERVER_NAME}]`);
  say(deps, `  command = "scuttle"`);
  say(deps, `  args = ${JSON.stringify(args)}`);

  if (discovery === null || token === null) return 0;

  const http = {
    mcpServers: {
      [SERVER_NAME]: {
        type: "http",
        url: discovery.url,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  };

  say(deps);
  say(deps, "HTTP, for clients without stdio. The port can change when Scuttle restarts.");
  say(deps, "Keep this token secret; it lets any local app message your Scuttleheads:");
  say(deps, JSON.stringify(http, null, 2));

  return 0;
}

function rotate(deps: CliDeps, dataDirFlag: string | undefined): number {
  const resolved = resolveMcpDataDir(deps, dataDirFlag);

  if (resolved === null) {
    warn(
      deps,
      "No Scuttle data dir found. Pass --data-dir DIR, the folder Scuttle stores data in.",
    );

    return 1;
  }

  rotateBotsMcpToken(resolved.dataDir);
  say(deps, `✓ Rotated the Scuttleheads token in ${botsMcpPaths(resolved.dataDir).tokenPath}.`);
  say(deps, "  `scuttle mcp` picks it up on its next request. Update any HTTP client config;");
  say(deps, "  `scuttle mcp config` prints the new one.");

  return 0;
}
