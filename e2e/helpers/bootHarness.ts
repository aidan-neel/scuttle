import { setupFixture } from "../../scripts/e2e/fixtures.ts";
import { startHarness } from "../../scripts/e2e/harness.ts";
import { READY_PREFIX, type ScuttleInstance } from "./instance.ts";

const mode = process.argv[2];
if (mode !== "vite" && mode !== "dist") {
  throw new Error(`Usage: bun e2e/helpers/bootHarness.ts <vite|dist>, got ${String(mode)}`);
}

const h = await startHarness({
  web: mode,
  home: "isolated",
  startupProbes: false,
  keepTemp: false,
  log: (line) => console.error(line),
});

let stopping: Promise<void> | null = null;
const shutdown = () => {
  stopping ??= h.stop().finally(() => process.exit(0));
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
process.stdin.resume();

try {
  if (h.sessionCookie === null) throw new Error("The server has no login.");
  const fx = await setupFixture(h);
  const instance: ScuttleInstance = {
    serverUrl: h.serverUrl,
    webUrl: h.webUrl ?? h.serverUrl,
    cookieName: h.sessionCookie.name,
    cookieValue: h.sessionCookie.value,
    repoDir: fx.repoDir,
    projectId: fx.projectId,
    providerId: fx.model.providerId,
    providerKind: fx.model.providerKind,
    modelSlug: fx.model.model,
  };
  process.stdout.write(`${READY_PREFIX}${JSON.stringify(instance)}\n`);
} catch (err) {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  await h.stop();
  process.exit(1);
}
