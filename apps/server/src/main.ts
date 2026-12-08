import * as Effect from "effect/Effect";
import { defaultServerConfig } from "./config.ts";
import { hydrateShellPath } from "./providers/shellPath.ts";
import { startScuttleServer } from "./server.ts";
import { defaultAstackModelsPath } from "./services/astackModelsFallback.ts";

const isAddrInUseError = (err: unknown): boolean =>
  typeof err === "object" &&
  err !== null &&
  "code" in err &&
  (err as { readonly code?: unknown }).code === "EADDRINUSE";

const startWithFallback = async () => {
  const astackModelsPath = defaultAstackModelsPath();
  const config = defaultServerConfig();
  try {
    return await startScuttleServer({ astackModelsPath });
  } catch (err) {
    if (process.env.SCUTTLE_PORT_FALLBACK === "1" && config.port !== 0 && isAddrInUseError(err)) {
      return await startScuttleServer({ astackModelsPath, port: 0 });
    }
    throw err;
  }
};

await hydrateShellPath();
const handle = await startWithFallback();
process.stdout.write(
  `SCUTTLE_SERVER_READY ${JSON.stringify({ host: handle.host, port: handle.port, url: handle.url })}\n`,
);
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
  } catch (error) {
    process.stderr.write(`Scuttle server shutdown failed: ${String(error)}\n`);
    process.exit(1);
  }
  process.exit(0);
};

if (process.env.SCUTTLE_EXIT_ON_STDIN_EOF === "1") {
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
