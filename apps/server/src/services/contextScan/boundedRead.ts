import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

export const MAX_CONTEXT_FILE_BYTES = 512 * 1024;

const OPEN_FLAGS = NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0);

/** Opens once, rejects symlinks and non-regular or oversized files, and reads only the fstat size. */
export const readBoundedText = async (realPath: string): Promise<string | null> => {
  const handle = await NodeFSP.open(realPath, OPEN_FLAGS).catch(() => null);
  if (handle === null) return null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_CONTEXT_FILE_BYTES) return null;
    const buffer = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const { bytesRead } = await handle.read(buffer, offset, stat.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return buffer.toString("utf8", 0, offset);
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
};

export const statRegularFile = async (
  realPath: string,
): Promise<{ readonly mtimeMs: number; readonly size: number } | null> => {
  const stat = await NodeFSP.lstat(realPath).catch(() => null);
  if (stat === null || !stat.isFile() || stat.size > MAX_CONTEXT_FILE_BYTES) return null;
  return { mtimeMs: stat.mtimeMs, size: stat.size };
};
