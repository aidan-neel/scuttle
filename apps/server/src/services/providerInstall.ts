import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { isInsideDir } from "./worktree/gitWorktree.ts";

/** The folder that holds a CLI's real file, when Scuttle may not write to it. */
export const unwritableInstallDir = (resolvedPath: string | undefined): string | undefined => {
  if (resolvedPath === undefined) return undefined;
  let dir: string;
  try {
    dir = NodePath.dirname(NodeFS.realpathSync(resolvedPath));
  } catch {
    return undefined;
  }
  try {
    NodeFS.accessSync(dir, NodeFS.constants.W_OK);
    return undefined;
  } catch {
    return dir;
  }
};

/** Whether `npm install -g` replaces this CLI. With several Node versions it can add a second copy. */
export const isInNpmRoot = (resolvedPath: string, npmRoot: string): boolean =>
  isInsideDir(resolvedPath, npmRoot) ||
  NodePath.relative(NodePath.dirname(resolvedPath), NodePath.dirname(npmRoot)) === "";
