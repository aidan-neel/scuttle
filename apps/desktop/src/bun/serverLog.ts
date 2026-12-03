import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const MAX_SERVER_LOG_BYTES = 5 * 1024 * 1024;

export const createServerLogWriter = (logDir: string, maxBytes = MAX_SERVER_LOG_BYTES) => {
  const logPath = NodePath.join(logDir, "server.log");
  const archivePath = NodePath.join(logDir, "server.1.log");

  return (chunk: Uint8Array): void => {
    const bytes = chunk.subarray(Math.max(0, chunk.length - maxBytes));

    try {
      const current = NodeFS.lstatSync(logPath, { throwIfNoEntry: false });
      if (current === undefined) {
        NodeFS.mkdirSync(logDir, { recursive: true, mode: 0o700 });
      } else if (!current.isFile()) {
        return;
      } else if (current.size + bytes.length > maxBytes) {
        NodeFS.renameSync(logPath, archivePath);
      }

      NodeFS.appendFileSync(logPath, bytes, { mode: 0o600 });
    } catch {
      return;
    }
  };
};
