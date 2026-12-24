import { expect } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { removeDir } from "./removeDir.ts";

export const IS_WINDOWS = process.platform === "win32";

const probeFileLinks = (): boolean => {
  if (!IS_WINDOWS) return true;

  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-link-probe-"));
  try {
    const target = NodePath.join(dir, "target");
    NodeFS.writeFileSync(target, "");
    NodeFS.symlinkSync(target, NodePath.join(dir, "link"));
    return true;
  } catch {
    return false;
  } finally {
    removeDir(dir);
  }
};

/** False on Windows without Developer Mode or admin rights, which file symlinks need there. */
export const CAN_LINK_FILES = probeFileLinks();

/** Links a folder. Windows gets a junction, which needs no privilege but only takes a full path. */
export const linkDir = (target: string, link: string): void =>
  NodeFS.symlinkSync(
    IS_WINDOWS ? NodePath.resolve(NodePath.dirname(link), target) : target,
    link,
    "junction",
  );

/** Checks permission bits. Windows has none: it reports every writable file as 0666. */
export const expectMode = (path: string, mode: number): void => {
  if (IS_WINDOWS) return;
  expect(NodeFS.statSync(path).mode & 0o777).toBe(mode);
};
