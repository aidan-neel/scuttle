import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import { isInside } from "./scanDiscovery.ts";

export const MAX_CONTEXT_FILE_BYTES = 512 * 1024;

const OPEN_FLAGS = NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0);

const sameFile = (a: NodeFS.BigIntStats, b: NodeFS.BigIntStats): boolean =>
  a.dev === b.dev && a.ino === b.ino;

/** Where the open descriptor really points: `/proc/self/fd` on Linux, a fresh realpath elsewhere. */
const openedPath = async (fd: number, realPath: string): Promise<string | null> => {
  const viaProc = await NodeFSP.readlink(`/proc/self/fd/${fd}`).catch(() => null);
  return viaProc ?? (await NodeFSP.realpath(realPath).catch(() => null));
};

/**
 * Opens once, rejects symlinks and non-regular or oversized files, and reads only the fstat size.
 * Confinement is checked before the open and again against the opened descriptor, so a parent
 * directory swapped for a symlink between discovery and open is rejected.
 */
export const readBoundedText = async (
  realPath: string,
  canonicalRoot: string,
): Promise<string | null> => {
  const before = await NodeFSP.realpath(realPath).catch(() => null);
  if (before === null || !isInside(canonicalRoot, before)) return null;
  const handle = await NodeFSP.open(realPath, OPEN_FLAGS).catch(() => null);
  if (handle === null) return null;
  try {
    const stat = await handle.stat({ bigint: true });
    const size = Number(stat.size);
    if (!stat.isFile() || size > MAX_CONTEXT_FILE_BYTES) return null;
    const opened = await openedPath(handle.fd, realPath);
    if (opened === null || !isInside(canonicalRoot, opened)) return null;
    const target = await NodeFSP.stat(opened, { bigint: true }).catch(() => null);
    if (target === null || !sameFile(stat, target)) return null;
    const buffer = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await handle.read(buffer, offset, size - offset, offset);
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
