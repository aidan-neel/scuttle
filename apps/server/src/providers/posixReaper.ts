import { dirname } from "node:path";
import { makePosixTrees } from "./posixTree.ts";
import { FORCE_KILL_GRACE_MS, TREE_END_LIMIT_MS } from "./processTermination.ts";

/**
 * Outlives the server just long enough to end its provider processes. stdin carries `+pid` and
 * `-pid` lines and closes when the server exits for any reason, even a hard kill.
 */
const REAPER_SCRIPT = `
const { execFile } = require("node:child_process");
const trees = (${makePosixTrees.toString()})(execFile);
const roots = new Set();
let input = "";
const endAll = async () => {
  const ending = { graceMs: ${FORCE_KILL_GRACE_MS}, limitMs: ${TREE_END_LIMIT_MS} };
  await Promise.allSettled([...roots].map((rootPid) => trees.endTree({ rootPid, ...ending })));
  process.exit(0);
};
for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(name, () => {});
process.stdin.setEncoding("utf8");
process.stdin.on("data", (text) => {
  const lines = (input + text).split("\\n");
  input = lines.pop();
  for (const line of lines) {
    const pid = Number(line.slice(1));
    if (line[0] === "+") roots.add(pid);
    else roots.delete(pid);
  }
});
process.stdin.once("end", endAll);
`;

const watched = new Set<number>();

const spawnReaper = () => {
  const reaper = Bun.spawn([process.execPath, "-e", REAPER_SCRIPT], {
    // Bun loads .env and bunfig.toml from its working directory, so keep it out of the project.
    cwd: dirname(process.execPath),
    env: { ...process.env, BUN_BE_BUN: "1" },
    stdin: "pipe",
    stdout: "ignore",
    stderr: "ignore",
    detached: true,
  });
  reaper.unref();
  return reaper;
};

let current: ReturnType<typeof spawnReaper> | undefined;

const send = (lines: string) => {
  if (current === undefined || current.exitCode !== null || current.signalCode !== null) {
    current = spawnReaper();
    lines = [...watched].map((pid) => `+${pid}\n`).join("");
  }
  void current.stdin.write(lines);
  void current.stdin.flush();
};

/** Has the reaper end this process tree if the server dies first. */
export const watchWithReaper = (pid: number): void => {
  watched.add(pid);
  send(`+${pid}\n`);
};

export const unwatchWithReaper = (pid: number): void => {
  if (watched.delete(pid)) send(`-${pid}\n`);
};
