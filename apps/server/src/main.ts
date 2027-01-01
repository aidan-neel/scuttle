import * as Effect from "effect/Effect";
import { defaultServerConfig } from "./config.ts";
import { lockDesktopDatabase, publishDesktopEndpoint } from "./desktopEndpoint.ts";
import { installProcessGuard } from "./processGuard.ts";
import { startScuttleServer } from "./server.ts";

const isAddrInUseError = (err: unknown): boolean =>
  typeof err === "object" && err !== null && "code" in err && err.code === "EADDRINUSE";

const config = defaultServerConfig();
const endpoint = process.env.SCUTTLE_ENDPOINT_FILE;
const owned = process.env.SCUTTLE_EXIT_ON_STDIN_EOF === "1";
// Only a launcher that reads stdout itself asks for the token, because stdout often ends in a log.
const announceToken = process.env.SCUTTLE_READY_TOKEN === "1";
delete process.env.SCUTTLE_READY_TOKEN;
const instance = endpoint ? crypto.randomUUID() : undefined;
const options = instance ? { desktopInstance: instance } : {};

const startWithFallback = async () => {
  try {
    return await startScuttleServer(config, options);
  } catch (err) {
    if (process.env.SCUTTLE_PORT_FALLBACK === "1" && config.port !== 0 && isAddrInUseError(err)) {
      return await startScuttleServer({ ...config, port: 0 }, options);
    }
    throw err;
  }
};

const release =
  (endpoint || owned) && config.dbPath !== ":memory:"
    ? lockDesktopDatabase(config.dbPath)
    : undefined;
const handle = await startWithFallback();
const withdraw =
  endpoint && instance
    ? publishDesktopEndpoint(endpoint, {
        url: handle.url,
        dbPath: config.dbPath,
        version: config.version,
        instance,
        token: handle.authToken,
      })
    : undefined;
installProcessGuard();
const { host, port, url } = handle;
const ready = { host, port, url, ...(announceToken ? { token: handle.authToken } : {}) };
process.stdout.write(`SCUTTLE_SERVER_READY ${JSON.stringify(ready)}\n`);
await Effect.runPromise(Effect.logInfo(`Scuttle server listening at ${handle.url}`));

const SHUTDOWN_DEADLINE_MS = 4_000;
let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  setTimeout(() => {
    process.stderr.write(
      `Scuttle server did not stop within ${SHUTDOWN_DEADLINE_MS}ms; exiting.\n`,
    );
    process.exit(1);
  }, SHUTDOWN_DEADLINE_MS);
  try {
    await handle.stop();
    withdraw?.();
    release?.();
  } catch (error) {
    process.stderr.write(`Scuttle server shutdown failed: ${String(error)}\n`);
    process.exit(1);
  }
  process.exit(0);
};

if (endpoint && process.platform === "win32") {
  process.stdin.once("data", (data: Buffer) => {
    if (data.toString().trim() === "stop") void shutdown();
  });
}

if (owned) {
  process.stdin.resume();
  process.stdin.once("end", () => {
    void shutdown();
  });
  process.stdin.once("close", () => {
    void shutdown();
  });
  if (process.stdin.readableEnded) {
    void shutdown();
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    void shutdown();
  });
}
