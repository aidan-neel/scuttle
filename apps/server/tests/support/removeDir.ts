import * as NodeFS from "node:fs";

const ATTEMPTS = 6;
const RETRY_STEP_MS = 50;
const HELD_OPEN = new Set(["EBUSY", "ENOTEMPTY", "EPERM", "EACCES"]);

const isHeldOpen = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  typeof error.code === "string" &&
  HELD_OPEN.has(error.code);

/**
 * Deletes a test's folder. Windows refuses while anything inside is open: `Database.close()` keeps
 * the file open until every unfinalized statement is collected, and a killed process lets go of its
 * folder a moment after it exits.
 */
export const removeDir = (dir: string): void => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      NodeFS.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === ATTEMPTS || !isHeldOpen(error)) throw error;
      Bun.gc(true);
      Bun.sleepSync(RETRY_STEP_MS * (attempt - 1));
    }
  }
};
