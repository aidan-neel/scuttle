import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const MAX_SERVER_LOG_BYTES = 5 * 1024 * 1024;

export const createRotatingLogWriter = (logDir: string, fileName: string, maxBytes: number) => {
  const logPath = NodePath.join(logDir, fileName);
  const archivePath = NodePath.join(logDir, fileName.replace(/\.log$/, ".1.log"));

  return (chunk: Uint8Array | string): void => {
    const data = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    const bytes = data.subarray(Math.max(0, data.length - maxBytes));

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

export const createServerLogWriter = (logDir: string, maxBytes = MAX_SERVER_LOG_BYTES) =>
  createRotatingLogWriter(logDir, "server.log", maxBytes);
