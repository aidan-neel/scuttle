import { afterEach } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { makeTempGitRepo } from "./gitRepo.ts";
import { removeDir } from "./removeDir.ts";

/** Temp directories made or tracked during a test are removed once it ends. */
export const useTempDirs = () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length > 0) removeDir(dirs.pop()!);
  });
  const track = (dir: string) => {
    dirs.push(dir);
    return dir;
  };
  const make = (prefix: string) =>
    track(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
  return {
    track,
    make,
    /** A Git repo at `<root>/repo` with one commit of `files`. */
    gitRepo: (prefix: string, files?: Readonly<Record<string, string>>) => {
      const root = make(prefix);
      return { root, repo: makeTempGitRepo(root, "repo", files ? { files } : {}) };
    },
  };
};
