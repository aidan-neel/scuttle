import * as Effect from "effect/Effect";
import { readCloudConfig } from "./config.ts";
import { startCloudServer } from "./server.ts";

const config = await Effect.runPromise(readCloudConfig(process.env)).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

const handle = await startCloudServer({ config });
await Effect.runPromise(
  Effect.logInfo(`Scuttle Cloud listening at ${handle.url}, public URL ${config.publicUrl}`),
);
if (config.github === null) {
  await Effect.runPromise(
    Effect.logWarning(
      "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are unset; GitHub sign-in is disabled. Email sign-in still works.",
    ),
  );
}

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  await handle.stop();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
