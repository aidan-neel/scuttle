import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { DevServerSnapshot, ServerPushEvent, TunnelSnapshot } from "@scuttle/contracts";
import { EnvironmentId } from "@scuttle/contracts";
import { DevServerId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as EventBus from "../../../src/services/EventBus.ts";
import {
  DevServerError,
  DevServerService,
} from "../../../src/services/devServers/DevServerService.ts";
import {
  layerWith,
  TunnelError,
  TunnelService,
  type TunnelEnvironmentResolver,
} from "../../../src/services/devServers/TunnelService.ts";
import type { SshHandle } from "../../../src/services/devServers/tunnelSsh.ts";

const envId = EnvironmentId.make("env_mini");
const devId = DevServerId.make("dev_1");

const runningServer = (port: number): DevServerSnapshot => ({
  id: devId,
  origin: "managed",
  projectId: null,
  threadId: null,
  name: "web",
  command: "bun dev",
  cwd: "/tmp",
  startedAt: "2026-01-01T00:00:00.000Z",
  lastOutputAt: null,
  status: "running",
  pid: 1,
  port,
  url: `http://127.0.0.1:${port}`,
});

const unsupported = () => Effect.die("unused in tunnel tests");

const fakeDevServers = (port: number) =>
  Layer.succeed(
    DevServerService,
    DevServerService.of({
      start: unsupported,
      list: () => Effect.succeed([]),
      get: (id) =>
        id === devId
          ? Effect.succeed(runningServer(port))
          : Effect.fail(new DevServerError({ reason: "not-found", detail: "No such dev server." })),
      stop: unsupported,
      restart: unsupported,
      logs: unsupported,
      release: unsupported,
      restore: unsupported,
    }),
  );

const resolver: TunnelEnvironmentResolver = (id) =>
  Effect.succeed({ id, name: "Mac mini", ssh: { target: "aidan@mini.local", port: 2222 } });

interface FakeSsh {
  readonly args: Array<ReadonlyArray<string>>;
  readonly signals: string[];
  readonly spawn: (args: ReadonlyArray<string>) => SshHandle;
}

const listeners: Array<{ stop: (force?: boolean) => void }> = [];

const fakeSsh = (options: { readonly forward: boolean }): FakeSsh => {
  const args: Array<ReadonlyArray<string>> = [];
  const signals: string[] = [];

  const spawn = (argv: ReadonlyArray<string>): SshHandle => {
    args.push(argv);

    const spec = argv[argv.indexOf("-L") + 1] ?? "";
    const localPort = Number(spec.split(":")[1]);
    const listener = options.forward
      ? Bun.listen({ hostname: "127.0.0.1", port: localPort, socket: { data() {} } })
      : null;
    if (listener !== null) listeners.push(listener);

    let resolveExit: (code: number) => void = () => {};
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });

    return {
      pid: 4242,
      kill: (signal) => {
        signals.push(signal);
        listener?.stop(true);
        resolveExit(0);
      },
      exited,
      stderr: () => "",
    };
  };

  return { args, signals, spawn };
};

const portOf = (server: { readonly port: number | undefined }) => server.port ?? 0;

const bunServers: Array<{ stop: (force?: boolean) => void }> = [];

const startUpstream = () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => new Response(`hello ${new URL(request.url).pathname}${request.method}`),
  });
  bunServers.push(server);

  return server;
};

afterEach(() => {
  for (const server of bunServers.splice(0)) server.stop(true);
  for (const listener of listeners.splice(0)) listener.stop(true);
});

const run = <A>(
  program: Effect.Effect<A, unknown, TunnelService | EventBus.EventBus>,
  options: { readonly ssh?: FakeSsh; readonly devPort?: number; readonly timeout?: number } = {},
) => {
  const layer = layerWith({
    resolveEnvironment: resolver,
    ...(options.ssh === undefined ? {} : { spawnSsh: options.ssh.spawn }),
    connectTimeoutMs: options.timeout ?? 2_000,
  }).pipe(Layer.provideMerge(EventBus.layer), Layer.provide(fakeDevServers(options.devPort ?? 1)));

  return Effect.runPromise(program.pipe(Effect.provide(layer)));
};

const rejection = async (program: Effect.Effect<unknown, TunnelError, never>) =>
  Effect.runPromise(Effect.flip(program));

const isOpen = (tunnel: TunnelSnapshot) => tunnel.status === "open";

describe("TunnelService local tunnels", () => {
  it("opens a local tunnel to a live server and proxies its body", async () => {
    const upstream = startUpstream();
    const port = portOf(upstream);

    const body = await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        const { tunnel, reused } = yield* service.open({ remotePort: port });
        expect(tunnel.status).toBe("open");
        expect(reused).toBe(false);
        expect(tunnel.localUrl).toBe(`http://127.0.0.1:${port}`);
        expect(tunnel.proxyPath).toBe(`/api/tunnels/${tunnel.id}/proxy/`);
        expect(tunnel.label).toBe(`This machine:${port}`);

        const response = yield* service.proxy(
          tunnel.id,
          new Request("http://scuttle.test/api/tunnels/x/proxy/a?b=1", {
            method: "POST",
            body: "x",
          }),
          "/a",
        );

        return yield* Effect.promise(() => response.text());
      }),
    );

    expect(body).toBe("hello /aPOST");
  });

  it("reuses an open tunnel for the same port with the same id", async () => {
    const port = portOf(startUpstream());

    await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        const first = yield* service.open({ remotePort: port });
        const second = yield* service.open({ remotePort: port });

        expect(second.reused).toBe(true);
        expect(second.tunnel.id).toBe(first.tunnel.id);
        expect(yield* service.list()).toHaveLength(1);
      }),
    );
  });

  it("replaces a tunnel in error state with a fresh one", async () => {
    const upstream = startUpstream();
    const port = portOf(upstream);
    upstream.stop(true);

    await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        const failed = yield* service.open({ remotePort: port });
        expect(failed.tunnel.status).toBe("error");

        const again = yield* service.open({ remotePort: port });
        expect(again.reused).toBe(false);
        expect(again.tunnel.id).not.toBe(failed.tunnel.id);
        expect(yield* service.list()).toHaveLength(1);
      }),
    );
  });

  it("uses the dev server port and name, and rejects unknown dev servers", async () => {
    const port = portOf(startUpstream());

    await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        const { tunnel } = yield* service.open({ devServerId: devId });
        expect(tunnel.remotePort).toBe(port);
        expect(tunnel.label).toBe("web");
        expect(tunnel.devServerId).toBe(devId);

        const missing = yield* Effect.flip(service.open({ devServerId: DevServerId.make("nope") }));
        expect(missing.reason).toBe("not-found");

        const noPort = yield* Effect.flip(service.open({}));
        expect(noPort.reason).toBe("invalid");
      }),
      { devPort: port },
    );
  });

  it("closes a tunnel, publishes tunnel.closed, and reports unknown ids", async () => {
    const port = portOf(startUpstream());

    await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        const bus = yield* EventBus.EventBus;
        const events: ServerPushEvent[] = [];
        bus.subscribe((event) => events.push(event));

        const { tunnel } = yield* service.open({ remotePort: port });
        yield* service.close(tunnel.id);

        expect(events.map((event) => event.kind)).toEqual([
          "tunnel.updated",
          "tunnel.updated",
          "tunnel.closed",
        ]);
        expect(yield* service.list()).toHaveLength(0);

        const gone = yield* Effect.flip(service.close(tunnel.id));
        expect(gone.reason).toBe("not-found");
        const proxied = yield* Effect.flip(service.proxy(tunnel.id, new Request("http://x/"), "/"));
        expect(proxied.reason).toBe("not-found");
      }),
    );
  });
});

describe("TunnelService SSRF guard", () => {
  const hostile = [
    "169.254.169.254",
    "10.0.0.5",
    "example.com",
    "0.0.0.0",
    "127.0.0.1@evil.com",
    "127.0.0.1:80",
    "192.168.1.10",
  ];

  for (const remoteHost of hostile) {
    it(`refuses remoteHost ${remoteHost} before any connection`, async () => {
      const ssh = fakeSsh({ forward: true });

      await run(
        Effect.gen(function* () {
          const service = yield* TunnelService;
          const local = yield* Effect.flip(service.open({ remoteHost, remotePort: 80 }));
          const remote = yield* Effect.flip(
            service.open({ remoteHost, remotePort: 80, environmentId: envId }),
          );

          expect(local.reason).toBe("forbidden");
          expect(remote.reason).toBe("forbidden");
          expect(ssh.args).toHaveLength(0);
          expect(yield* service.list()).toHaveLength(0);
        }),
        { ssh },
      );
    });
  }

  it("proxies only to 127.0.0.1 on the tunnel's port, never a URL from the request", async () => {
    const upstream = startUpstream();
    const port = portOf(upstream);
    const seen: string[] = [];
    const realFetch = globalThis.fetch.bind(globalThis);
    const spy = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        (input: Request | URL | string, init?: RequestInit) => {
          seen.push(String(input instanceof Request ? input.url : input));

          return realFetch(input, init);
        },
        { preconnect: () => undefined },
      ),
    );

    try {
      await run(
        Effect.gen(function* () {
          const service = yield* TunnelService;
          const { tunnel } = yield* service.open({ remotePort: port });
          const request = new Request("http://evil.test/api/x?q=1", {
            headers: { host: "evil.test" },
          });

          yield* service.proxy(tunnel.id, request, "//evil.test/path");
          const bad = yield* Effect.flip(service.proxy(tunnel.id, request, "@evil.test/"));
          expect(bad.reason).toBe("invalid");
        }),
      );
    } finally {
      spy.mockRestore();
    }

    expect(seen).toEqual([`http://127.0.0.1:${port}//evil.test/path?q=1`]);
  });
});

describe("TunnelService ssh tunnels", () => {
  it("spawns ssh with a safe argv and opens once the forward is listening", async () => {
    const ssh = fakeSsh({ forward: true });

    await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        const { tunnel } = yield* service.open({ environmentId: envId, remotePort: 5173 });

        expect(tunnel.status).toBe("open");
        expect(tunnel.transport).toBe("ssh");
        expect(tunnel.label).toBe("Mac mini:5173");

        const argv = ssh.args[0] ?? [];
        const forward = `127.0.0.1:${tunnel.localPort}:127.0.0.1:5173`;
        expect(argv).toContain("-N");
        expect(argv[argv.indexOf("ExitOnForwardFailure=yes") - 1]).toBe("-o");
        expect(argv[argv.indexOf("-L") + 1]).toBe(forward);
        expect(argv.at(-2)).toBe("--");
        expect(argv.at(-1)).toBe("aidan@mini.local");
        expect(argv).toContain("2222");

        yield* service.close(tunnel.id);
        expect(ssh.signals).toEqual(["SIGTERM"]);
      }),
      { ssh },
    );
  });

  it("dedupes per environment and remote port", async () => {
    const ssh = fakeSsh({ forward: true });

    await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        const first = yield* service.open({ environmentId: envId, remotePort: 3000 });
        const again = yield* service.open({ environmentId: envId, remotePort: 3000 });
        const other = yield* service.open({ environmentId: envId, remotePort: 3001 });

        expect(again.reused).toBe(true);
        expect(again.tunnel.id).toBe(first.tunnel.id);
        expect(other.reused).toBe(false);
        expect(ssh.args).toHaveLength(2);
        expect((yield* service.list()).filter(isOpen)).toHaveLength(2);
      }),
      { ssh },
    );
  });

  it("rejects a hostile target from the resolver before spawning ssh", async () => {
    const ssh = fakeSsh({ forward: true });
    const hostileResolver: TunnelEnvironmentResolver = () =>
      Effect.fail(new TunnelError({ reason: "environment", detail: "not a valid SSH target" }));
    const layer = layerWith({ resolveEnvironment: hostileResolver, spawnSsh: ssh.spawn }).pipe(
      Layer.provideMerge(EventBus.layer),
      Layer.provide(fakeDevServers(1)),
    );

    const error = await rejection(
      TunnelService.use((service) => service.open({ environmentId: envId, remotePort: 80 })).pipe(
        Effect.provide(layer),
      ),
    );

    expect(error.reason).toBe("environment");
    expect(ssh.args).toHaveLength(0);
  });

  it("marks the tunnel error when ssh never opens the port, and kills it", async () => {
    const ssh = fakeSsh({ forward: false });

    await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        const { tunnel } = yield* service.open({ environmentId: envId, remotePort: 9000 });

        expect(tunnel.status).toBe("error");
        expect(ssh.signals).toEqual(["SIGTERM"]);
      }),
      { ssh, timeout: 300 },
    );
  });

  it("fails linked environments when no resolver is configured", async () => {
    const layer = layerWith().pipe(
      Layer.provideMerge(EventBus.layer),
      Layer.provide(fakeDevServers(1)),
    );
    const error = await rejection(
      TunnelService.use((service) => service.open({ environmentId: envId, remotePort: 80 })).pipe(
        Effect.provide(layer),
      ),
    );

    expect(error.reason).toBe("environment");
    expect(error.detail).toBe("Linked environments are not available on this server.");
  });

  it("kills every ssh child when the layer shuts down", async () => {
    const ssh = fakeSsh({ forward: true });

    await run(
      Effect.gen(function* () {
        const service = yield* TunnelService;
        yield* service.open({ environmentId: envId, remotePort: 4000 });
        yield* service.open({ environmentId: envId, remotePort: 4001 });
        expect(ssh.signals).toHaveLength(0);
      }),
      { ssh },
    );

    expect(ssh.signals).toEqual(["SIGTERM", "SIGTERM"]);
  });
});
