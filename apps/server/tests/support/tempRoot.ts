import { afterEach, beforeEach } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { removeDir } from "./removeDir.ts";

/** Gives each test in the file its own empty folder. */
export const useTempRoot = (prefix: string) => {
  let root = "";
  beforeEach(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
  });
  afterEach(() => removeDir(root));

  const path = (...parts: ReadonlyArray<string>) => NodePath.join(root, ...parts);
  const write = (name: string, text: string): string => {
    NodeFS.mkdirSync(NodePath.dirname(path(name)), { recursive: true });
    NodeFS.writeFileSync(path(name), text);
    return path(name);
  };
  const read = (name: string): string => NodeFS.readFileSync(path(name), "utf8");
  return {
    root: () => root,
    path,
    write,
    read,
    exists: (name: string) => NodeFS.existsSync(path(name)),
  };
};
