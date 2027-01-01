import { isAbsolute, join, parse, resolve } from "node:path";

import { scuttleHome } from "../creds.ts";
import { type CliDeps, type RunningServer, say, warn } from "../deps.ts";
import { signInLink } from "../localServer.ts";

export const DEFAULT_SERVE_HOST = "127.0.0.1";

export const DEFAULT_SERVE_PORT = 4310;

export async function serveCommand(
  deps: CliDeps,
  options: {
    port?: string | undefined;
    host?: string | undefined;
    stateDir?: string | undefined;
    open: boolean;
  },
): Promise<number> {
  const port = parsePort(options.port);

  if (port === null) {
    warn(deps, `--port must be a whole number from 0 to 65535, not "${options.port}".`);

    return 2;
  }

  const host = options.host || DEFAULT_SERVE_HOST;
  const stateDir = resolveStateDir(deps, options.stateDir);
  let server: RunningServer;

  try {
    server = await deps.startServer(
      {
        host,
        port,
        stateDir,
        seedCwdProject: shouldSeedProject(deps.cwd, deps.homeDir),
      },
      {
        onBinaryUpdated: (version) =>
          say(deps, `Updated Scuttle to v${version}. Restart \`scuttle serve\` to use it.`),
      },
    );
  } catch (error) {
    warn(deps, describeStartFailure(error, host, port));

    return 1;
  }

  const url = browserUrl(host, server.port);

  say(deps, `Scuttle is running at ${url}`);
  say(deps, `State: ${stateDir}`);

  if (!deps.webUiEmbedded) {
    warn(deps, "This build has no embedded web UI, so only the API is served.");
  }

  if (!isLoopback(host)) {
    warn(
      deps,
      `Warning: listening on ${host}, so other machines can reach this server. ` +
        "They need a sign-in link, but the connection is not encrypted.",
    );
  }

  await offerSignIn(deps, { url, token: server.authToken, open: options.open });

  say(deps, "Press Ctrl-C to stop.");
  await untilAborted(deps.signal);
  say(deps, "Stopping Scuttle...");
  await server.stop();
  say(deps, "Stopped.");

  return 0;
}

async function offerSignIn(
  deps: CliDeps,
  { url, token, open }: { url: string; token: string; open: boolean },
): Promise<void> {
  const link = open || deps.interactive ? await signInLink(deps, url, token) : null;

  if (link !== null && deps.interactive) say(deps, `Sign in: ${link}`);

  say(deps, "For a new sign-in link, run `scuttle open`.");

  if (open && !(link !== null && (await deps.openUrl(link)))) {
    warn(deps, "Could not open a browser. Run `scuttle open` for a link.");
  }
}

const parsePort = (raw: string | undefined): number | null => {
  if (raw === undefined) return DEFAULT_SERVE_PORT;

  if (!/^\d{1,5}$/.test(raw)) return null;

  const port = Number(raw);

  return port <= 65535 ? port : null;
};

function resolveStateDir(deps: CliDeps, raw: string | undefined): string {
  if (!raw) return scuttleHome(deps);

  if (raw === "~") return deps.homeDir;

  if (raw.startsWith("~/")) return join(deps.homeDir, raw.slice(2));

  return isAbsolute(raw) ? raw : resolve(deps.cwd, raw);
}

const shouldSeedProject = (cwd: string, homeDir: string): boolean =>
  cwd !== homeDir && cwd !== parse(cwd).root;

const WILDCARD_LOOPBACK: Readonly<Record<string, string>> = { "0.0.0.0": "127.0.0.1", "::": "::1" };

export function browserUrl(host: string, port: number): string {
  const reachable = WILDCARD_LOOPBACK[host] ?? host;
  const bracketed = reachable.includes(":") ? `[${reachable}]` : reachable;

  return `http://${bracketed}:${port}`;
}

export const isLoopback = (host: string): boolean =>
  host === "localhost" || host === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);

export function describeStartFailure(error: unknown, host: string, port: number): string {
  if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
    return `Port ${port} on ${host} is already in use. If \`scuttle service status\` says running, Scuttle is already there. Otherwise stop the other server, or pass --port <n> (--port 0 picks a free port).`;
  }

  return `Scuttle could not start: ${error instanceof Error ? error.message : String(error)}`;
}

export const untilAborted = (signal: AbortSignal): Promise<void> =>
  new Promise((done) => {
    if (signal.aborted) return done();

    signal.addEventListener("abort", () => done(), { once: true });
  });
