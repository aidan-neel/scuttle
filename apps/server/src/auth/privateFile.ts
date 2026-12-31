import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

/** Writes through a temp file so a reader never sees half a file, with owner-only access. */
export const writePrivateFile = (path: string, text: string): void => {
  const temp = `${path}.${NodeCrypto.randomUUID()}.tmp`;
  const fd = NodeFS.openSync(temp, "wx", 0o600);
  try {
    NodeFS.writeSync(fd, text);
  } finally {
    NodeFS.closeSync(fd);
  }
  NodeFS.renameSync(temp, path);
  NodeFS.chmodSync(path, 0o600);
};

export const readIfExists = (path: string): string | null => {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
};
