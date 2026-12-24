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
  command: \`bun "\${process.argv[2]}"\`,
  cwd: process.cwd(),
  env: process.env,
  onData: (_stream, text) => process.stdout.write(text),
  onClosed: () => {},
});
setInterval(() => {}, 1_000);
`;
const SERVER = `
const { port } = Bun.serve({ port: 0, fetch: () => new Response("ok") });
console.log(port + " " + process.pid);
`;

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("spawnWatched", () => {
  it("takes the server down when its Scuttle is killed outright", async () => {
    // Windows locks a process's working directory, so nothing may run inside the temp folder.
    const dir = dirs.make("devserver-watchdog-");
    const server = join(dir, "server.js");
    writeFileSync(server, SERVER);
    writeFileSync(join(dir, "host.ts"), HOST);
    const host = Bun.spawn([process.execPath, join(dir, "host.ts"), server], { stdout: "pipe" });
    const { value } = await host.stdout.getReader().read();
    const [port = 0, pid = 0] = new TextDecoder().decode(value).trim().split(" ").map(Number);
    expect(await probePort(port)).toBe(true);
    expect(isAlive(pid)).toBe(true);

    host.kill("SIGKILL");

    await waitUntil(async () => !isAlive(pid) && !(await probePort(port)));
  });
});
