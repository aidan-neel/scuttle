import { tmpdir } from "node:os";
import { runCliProbe } from "./adapterSupport.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { killProcessTree } from "./processTree.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";

// The Agent SDK's initialize reply includes both the selectable models and sign-in state.
const request = {
  type: "control_request",
  request_id: "models",
  request: { subtype: "initialize" },
};

const initializeClaude = async (
  command: string,
  env: Record<string, string>,
  signal: AbortSignal,
) => {
  const target = resolveSpawnTarget(command, [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--safe-mode",
    "--strict-mcp-config",
  ]);
  const proc = Bun.spawn([target.command, ...target.args], {
    env,
    cwd: tmpdir(),
    stdin: Buffer.from(JSON.stringify(request) + "\n"),
    stdout: "pipe",
    stderr: "pipe",
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  const abort = () => killProcessTree(proc, "SIGKILL");
  signal.addEventListener("abort", abort, { once: true });
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(safeErrorLine(stderr) || "Claude exited with status " + code);
    return stdout;
  } finally {
    signal.removeEventListener("abort", abort);
  }
};

export const claudeCli = { version: runCliProbe, initialize: initializeClaude };
