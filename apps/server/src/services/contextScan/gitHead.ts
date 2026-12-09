import { constants } from "node:fs";
import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";

const SHA = /^[0-9a-f]{40,64}$/;

const SAFE_REF = /^refs\/[A-Za-z0-9._\-/]+$/;

const MAX_GIT_META_BYTES = 4096;

const isSmallRegularFile = (st: { isFile(): boolean; size: number }): boolean =>
  st.isFile() && st.size <= MAX_GIT_META_BYTES;

const readText = async (path: string): Promise<string | undefined> => {
  try {
    if (!isSmallRegularFile(await NodeFS.stat(path))) return undefined;

    const handle = await NodeFS.open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    try {
      if (!isSmallRegularFile(await handle.stat())) return undefined;

      const buf = Buffer.allocUnsafe(MAX_GIT_META_BYTES + 1);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      if (bytesRead > MAX_GIT_META_BYTES) return undefined;

      return buf.toString("utf8", 0, bytesRead).trim();
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
};

const resolveGitDir = async (cwd: string): Promise<string | undefined> => {
  const dotGit = NodePath.join(cwd, ".git");
  try {
    const stat = await NodeFS.stat(dotGit);
    if (stat.isDirectory()) return dotGit;
    if (!stat.isFile()) return undefined;
  } catch {
    return undefined;
  }
  const pointer = await readText(dotGit);
  if (pointer === undefined || !pointer.startsWith("gitdir: ")) return undefined;
  return NodePath.resolve(cwd, pointer.slice("gitdir: ".length).trim());
};

/** Resolves HEAD from loose files in the checkout root. Returns undefined on any miss, so the caller can ask git. */
export const readHeadShaFromDisk = async (cwd: string): Promise<string | undefined> => {
  const gitDir = await resolveGitDir(cwd);
  if (gitDir === undefined) return undefined;
  const head = await readText(NodePath.join(gitDir, "HEAD"));
  if (head === undefined) return undefined;
  if (SHA.test(head)) return head;
  if (!head.startsWith("ref: ")) return undefined;
  const ref = head.slice("ref: ".length).trim();
  if (!SAFE_REF.test(ref) || ref.includes("..")) return undefined;
  const commonPointer = await readText(NodePath.join(gitDir, "commondir"));
  const commonDir = commonPointer === undefined ? gitDir : NodePath.resolve(gitDir, commonPointer);
  const sha = await readText(NodePath.join(commonDir, ref));
  return sha !== undefined && SHA.test(sha) ? sha : undefined;
};
