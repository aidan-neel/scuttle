import { open, realpath } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import * as Effect from "effect/Effect";

export const readProjectFile = (cwd: string, path: string, limit: number) =>
  Effect.tryPromise(async () => {
    const root = await realpath(cwd);
    const file = await realpath(join(root, path));
    const name = relative(root, file);
    if (isAbsolute(name) || name.startsWith("..")) return "";
    const handle = await open(file, "r");
    try {
      if (!(await handle.stat()).isFile()) return "";
      const buffer = Buffer.alloc(limit);
      const { bytesRead } = await handle.read(buffer);
      return buffer.toString("utf8", 0, bytesRead);
    } finally {
      await handle.close();
    }
  }).pipe(Effect.orElseSucceed(() => ""));

export const reviewGuidelines = Effect.fn("Review.guidelines")(function* (
  cwd: string,
  global: string,
) {
  for (const path of [
    "SCUTTLE_REVIEW.md",
    "RECODER.md",
    ".recoder/REVIEW.md",
    null,
    "AGENTS.md",
    "CLAUDE.md",
  ]) {
    const text = path === null ? global.slice(0, 16000) : yield* readProjectFile(cwd, path, 16000);
    if (text.trim()) return text.trim();
  }
  return "";
});
