import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { readExternalSkillRecord } from "./externalSkillStore.ts";

const isCopied = (source: string): boolean =>
  NodePath.basename(source) !== ".git" && !NodeFS.lstatSync(source).isSymbolicLink();

/** The checkout a first edit of `id` copies, or null when the personal copy already stands alone. */
export const checkoutToCopy = (db: Database, personalDir: string, id: string): string | null => {
  const record = readExternalSkillRecord(db, id);
  if (record === null || NodeFS.existsSync(NodePath.join(personalDir, id))) return null;
  return NodeFS.existsSync(record.checkoutPath) ? record.checkoutPath : null;
};

/**
 * Adds the checkout's other files beside an edited one, so the copy works without the checkout.
 * A failed copy is removed: left in place, it would pass for a finished one on the next save.
 */
export const copyRestOfCheckout = (checkoutPath: string, copyDir: string): void => {
  try {
    NodeFS.cpSync(checkoutPath, copyDir, { recursive: true, force: false, filter: isCopied });
  } catch (cause) {
    NodeFS.rmSync(copyDir, { recursive: true, force: true });
    throw cause;
  }
};
