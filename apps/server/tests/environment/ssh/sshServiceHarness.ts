import { afterEach } from "bun:test";
import { dirname, join } from "node:path";
import type { EnvironmentId, SshEnvironmentInput } from "@scuttle/contracts";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { AUTH_CHALLENGE } from "../../../src/auth/serverToken.ts";
import { makeAppLayer } from "../../../src/server.ts";
import { SshEnvironmentService } from "../../../src/services/environment/ssh/SshEnvironmentService.ts";
import { useTempDirs } from "../../support/tempDirs.ts";
import { makeWaitUntil } from "../../support/wait.ts";
import type { makeFakeSshHost } from "./fakeSshHost.ts";

export const DEVBOX: SshEnvironmentInput = { label: "Devbox", target: "dev@devbox", port: 2222 };
export const HEALTH = {
  status: "ok",
  service: "scuttle-server",
  version: "0.9.8",
  uptimeMs: 1,
  databaseReady: true,
  timestamp: "2026-12-07T00:00:00.000Z",
};

/** Opens the real service against a fake host, and stops everything after each test. */
export const useSshServices = () => {
  const cleanup: Array<() => void | Promise<void>> = [];
  afterEach(async () => {
    while (cleanup.length > 0) await cleanup.pop()?.();
  });

  const dirs = useTempDirs();
  const waitUntil = makeWaitUntil(8_000);

  const serve = (respond: (request: Request) => Response) => {
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: respond });
    cleanup.push(() => server.stop(true));

    return server.port ?? 0;
  };
  const serveScuttle = () => serve(() => Response.json(HEALTH));
  /** A Scuttle that needs `token()`, as a current one does. */
  const serveLockedScuttle = (token: () => string) =>
    serve((request) =>
      request.headers.get("authorization") === `Bearer ${token()}`
        ? Response.json(HEALTH)
        : new Response(null, { status: 401, headers: { "WWW-Authenticate": AUTH_CHALLENGE } }),
    );

  const openService = async (
    host: ReturnType<typeof makeFakeSshHost>,
    {
      dbPath = join(dirs.make("scuttle-ssh-"), "state.sqlite"),
      idleTimeoutMs,
    }: { readonly dbPath?: string; readonly idleTimeoutMs?: number } = {},
  ) => {
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath }, undefined, undefined, undefined, {
        sshEnvironmentOptions: {
          runner: host.runner,
          spawnSsh: host.spawnSsh,
          sshConfigPath: join(dirname(dbPath), "config"),
          idleTimeoutMs,
        },
      }),
    );
    cleanup.push(() => runtime.dispose());
    const service = await runtime.runPromise(SshEnvironmentService);
    const stateOf = async (id: EnvironmentId) => (await runtime.runPromise(service.get(id))).state;

    return {
      ...service,
      dbPath,
      run: runtime.runPromise,
      dispose: () => runtime.dispose(),
      stateOf,
      settled: async (id: EnvironmentId) => {
        await waitUntil(async () => (await stateOf(id)).kind !== "connecting");
        return stateOf(id);
      },
    };
  };

  return { openService, serve, serveLockedScuttle, serveScuttle, waitUntil };
};
