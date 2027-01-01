import { describe, expect, it } from "bun:test";
import { isObject } from "../../src/providers/guards.ts";
import { superviseProvider } from "../../src/providers/providerTree.ts";
import { StdioJsonRpcProcess } from "../../src/providers/stdioJsonRpc.ts";
import { isAlive } from "../support/providerProcessHost.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const temp = useTempDirs();

// On Windows a non-detached Bun child is tied to its parent's job and dies with it regardless.
// On POSIX it must stay in the provider's process group so tree ending can find it.
const spawnChild = `
const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
  stdio: ["ignore", "ignore", "ignore"],
  detached: process.platform === "win32",
  windowsHide: true,
});
`;

const providerScript = (lingerMs: number) => `${spawnChild}
console.log(child.pid);
await Bun.sleep(${lingerMs});
process.exit(0);
`;

const spawnProvider = (script: string) =>
  Bun.spawn([process.execPath, "-e", script], {
    stdout: "pipe",
    stderr: "ignore",
    detached: process.platform !== "win32",
    windowsHide: true,
  });

const readPid = async (stdout: ReadableStream<Uint8Array>): Promise<number> => {
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes("\n")) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return Number(text.trim());
};

const killIfAlive = (pid: number | undefined) => {
  if (pid !== undefined && isAlive(pid)) process.kill(pid, "SIGKILL");
};

describe("worker process tree cleanup", () => {
  it("ends surviving descendants when a supervised process exits with killTreeOnExit", async () => {
    const proc = spawnProvider(providerScript(500));
    let childPid: number | undefined;
    try {
      const tree = superviseProvider(proc, { killTreeOnExit: true });
      childPid = await readPid(proc.stdout);
      expect(isAlive(childPid)).toBe(true);
      await proc.exited;
      await waitUntil(() => !isAlive(childPid!));
      expect(isAlive(childPid)).toBe(false);
      await tree.ended;
    } finally {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
      killIfAlive(childPid);
    }
  });

  it("leaves descendants running when killTreeOnExit is not set", async () => {
    const proc = spawnProvider(providerScript(200));
    let childPid: number | undefined;
    try {
      superviseProvider(proc);
      childPid = await readPid(proc.stdout);
      expect(isAlive(childPid)).toBe(true);
      await proc.exited;
      await Bun.sleep(250);
      expect(isAlive(childPid)).toBe(true);
    } finally {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
      killIfAlive(childPid);
    }
  });

  it("ends child processes when an RPC process finishes with killTreeOnFinish", async () => {
    const cwd = temp.make("scuttle-rpc-tree-");
    const started = Promise.withResolvers<number>();
    const rpc = new StdioJsonRpcProcess({
      command: process.execPath,
      args: [
        "-e",
        `${spawnChild}
console.log(JSON.stringify({ method: "ready", params: { pid: child.pid } }));
setInterval(() => {}, 1000);
`,
      ],
      cwd,
      killTreeOnFinish: true,
      onNotification: ({ method, params }) => {
        if (method === "ready" && isObject(params) && typeof params.pid === "number") {
          started.resolve(params.pid);
        }
      },
    });
    let childPid: number | undefined;
    try {
      childPid = await started.promise;
      expect(isAlive(childPid)).toBe(true);
      await rpc.finish();
      await waitUntil(() => !isAlive(childPid!));
      expect(isAlive(childPid)).toBe(false);
    } finally {
      killIfAlive(childPid);
    }
  });
});
