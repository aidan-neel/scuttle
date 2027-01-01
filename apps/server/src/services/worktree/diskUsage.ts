import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { type CommandRunner, runCommand } from "../gitForge/processRunner.ts";

const DU_TIMEOUT_MS = 60_000;

/** Counts a hard-linked file once, like `du`, for systems that have no `du`. */
export const walkFolderBytes = async (folder: string): Promise<number> => {
  const seen = new Set<string>();
  let total = 0;
  const pending = [folder];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const entries = await NodeFS.promises.readdir(next, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = NodePath.join(next, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      const info = await NodeFS.promises.lstat(path).catch(() => null);
      if (info === null) continue;
      const id = `${info.dev}:${info.ino}`;
      if (info.nlink > 1 && seen.has(id)) continue;
      seen.add(id);
      total += info.size;
    }
  }
  return total;
};

/** Cloned files count in full, so copy-on-write worktrees take less space than this says. */
export const measureFolder = Effect.fn("diskUsage.measureFolder")(function* (
  folder: string,
  run: CommandRunner = runCommand,
) {
  if (!NodeFS.existsSync(folder)) return null;
  const result = yield* run(["du", "-sk", folder], { timeoutMs: DU_TIMEOUT_MS });
  // `du` still prints a total when it could not read some folder inside.
  const kilobytes = /^(\d+)\s/.exec(result.stdout)?.[1];
  if (kilobytes !== undefined) return Number(kilobytes) * 1024;
  if (result.exitCode !== 127) return null;
  return yield* Effect.promise(() => walkFolderBytes(folder));
});
