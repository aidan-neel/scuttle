import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** The temp file is opened `wx` with mode 0600, so the token is never readable by others. */
export const writePrivateJson = (path: string, state: unknown) => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    const fd = NodeFS.openSync(temp, "wx", 0o600);
    try {
      NodeFS.writeFileSync(fd, JSON.stringify(state, null, 2));
    } finally {
      NodeFS.closeSync(fd);
    }
    NodeFS.renameSync(temp, path);
  } catch (error) {
    NodeFS.rmSync(temp, { force: true });
    throw error;
  }
};
