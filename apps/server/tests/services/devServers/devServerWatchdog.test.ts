import { describe, expect, it } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { probePort } from "../../../src/services/devServers/portProbe.ts";
import { useTempDirs } from "../../support/tempDirs.ts";
import { waitUntil } from "../../support/wait.ts";

const dirs = useTempDirs();

const HOST = `
import { spawnShell } from ${JSON.stringify(
  join(import.meta.dir, "../../../src/services/devServers/devServerProcess.ts"),
)};
await spawnShell({
  command: "bun server.js",
  cwd: process.argv[2],
  env: process.env,
  onData: (_stream, text) => process.stdout.write(text),
  onClosed: () => {},
});
setInterval(() => {}, 1_000);
`;
const SERVER = `console.log(Bun.serve({ port: 0, fetch: () => new Response("ok") }).port);`;

describe("spawnWatched", () => {
  it("takes the server down when its Scuttle is killed outright", async () => {
    const cwd = dirs.make("devserver-watchdog-");
    writeFileSync(join(cwd, "server.js"), SERVER);
    writeFileSync(join(cwd, "host.ts"), HOST);
    const host = Bun.spawn([process.execPath, join(cwd, "host.ts"), cwd], { stdout: "pipe" });
    const { value } = await host.stdout.getReader().read();
    const port = Number(new TextDecoder().decode(value).trim());
    expect(await probePort(port)).toBe(true);

    host.kill("SIGKILL");

    await waitUntil(async () => !(await probePort(port)));
  });
});
