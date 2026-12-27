import { expect } from "bun:test";
import { statSync } from "node:fs";

/** Windows has no permission bits: it reports every writable file as 0666. */
export const HAS_FILE_MODES = process.platform !== "win32";

export const expectMode = (path: string, mode: number): void => {
  if (HAS_FILE_MODES) expect(statSync(path).mode & 0o777).toBe(mode);
};
