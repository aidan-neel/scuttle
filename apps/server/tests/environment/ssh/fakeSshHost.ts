import * as Net from "node:net";
import * as Effect from "effect/Effect";
import type {
  DeviceCommandResult,
  DeviceCommandRunner,
} from "../../../src/services/device/DeviceHost.ts";
import type { SpawnSsh, SshHandle } from "../../../src/services/devServers/tunnelSsh.ts";

export const HOST_FACTS =
  "Welcome to devbox\nscuttle-host-facts\nLinux\nx86_64\ndevbox.lan\n0.9.7\n";

const ok = (stdout = ""): DeviceCommandResult => ({ code: 0, stdout, stderr: "" });

export const sshFailure = (stderr: string, code = 255): DeviceCommandResult => ({
  code,
  stdout: "",
  stderr,
});

const forwardedPort = (args: ReadonlyArray<string>) =>
  Number(/^127\.0\.0\.1:(\d+):127\.0\.0\.1:4310$/.exec(args[args.indexOf("-L") + 1] ?? "")?.[1]);

/** An SSH host whose tunnels really forward to `port`, the server `scuttle serve` would run. */
export const makeFakeSshHost = (initial: {
  readonly port: number | null;
  readonly token?: string;
}) => {
  let { port, token } = initial;
  let facts = ok(HOST_FACTS);
  let onStart = () => {};
  const logins: string[] = [];
  const starts: string[] = [];
  const tokenReads: string[] = [];
  const tunnels = new Set<() => void>();

  const runner: DeviceCommandRunner = (command, args) =>
    Effect.sync(() => {
      const script = args.at(-1) ?? "";
      if (command !== "ssh") throw new Error(`Unexpected command ${command}.`);
      if (script.includes("nohup scuttle serve")) {
        starts.push(script);
        onStart();
        return ok();
      }
      if (script.includes("scuttle-server-token")) {
        tokenReads.push(script);
        return ok(token === undefined ? "" : `Welcome to devbox\nscuttle-server-token ${token}\n`);
      }
      if (script.includes("tail -n")) return ok("Error: port 4310 is taken\n");
      logins.push(args.at(-2) ?? "");
      return facts;
    });

  const spawnSsh: SpawnSsh = (args): SshHandle => {
    const exit = Promise.withResolvers<number>();
    const sockets = new Set<Net.Socket>();
    const listener = Net.createServer((client) => {
      if (port === null) {
        client.destroy();
        return;
      }
      const upstream = Net.connect(port, "127.0.0.1");
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on("error", () => socket.destroy());
      }
      client.on("close", () => upstream.destroy());
      upstream.on("close", () => client.destroy());
      client.pipe(upstream).pipe(client);
    });
    listener.listen(forwardedPort(args), "127.0.0.1");
    const close = () => {
      tunnels.delete(close);
      listener.close();
      for (const socket of sockets) socket.destroy();
      exit.resolve(255);
    };
    tunnels.add(close);

    return { pid: 4242, kill: close, exited: exit.promise, stderr: () => "" };
  };

  return {
    runner,
    spawnSsh,
    logins,
    starts,
    tokenReads,
    openTunnels: () => tunnels.size,
    dropTunnels: () => {
      for (const close of tunnels) close();
    },
    serveOn: (next: number | null, nextToken?: string) => {
      port = next;
      token = nextToken;
    },
    onStart: (run: () => void) => {
      onStart = run;
    },
    answerFacts: (result: DeviceCommandResult) => {
      facts = result;
    },
  };
};
