import * as fs from "node:fs";
import * as path from "node:path";
import type { DriveScope } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

export class DriveError extends Schema.TaggedError<DriveError>()("DriveError", {
  message: Schema.String,
}) {}

export const driveError = (error: unknown) =>
  error instanceof DriveError
    ? error
    : new DriveError({ message: error instanceof Error ? error.message : String(error) });

export function validatePath(relative: string) {
  const parts = relative.split("/");
  for (const part of parts) {
    if (!part.trim() || /[\\:\0]/.test(part) || /[. ]$/.test(part) || /^\.git$/i.test(part)) {
      throw new DriveError({ message: "Invalid Drive path" });
    }
  }
  return parts;
}

export function checkedPath(root: string, relative: string) {
  let current = path.resolve(root);
  for (const part of ["", ...validatePath(relative)]) {
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new DriveError({ message: "Drive paths cannot contain symbolic links" });
    }
  }
  return current;
}

export function scopeRoot(root: string, scope: DriveScope, scopeId: string) {
  if (scope === "global") return checkedPath(root, "global");
  if (!["project", "captain", "automation"].includes(scope) || validatePath(scopeId).length !== 1) {
    throw new DriveError({ message: "Invalid Drive scope" });
  }
  return checkedPath(root, `${scope}s/${scopeId}`);
}

export function resolveDriveFile(
  root: string,
  scope: DriveScope,
  scopeId: string,
  relativePath: string,
) {
  return checkedPath(scopeRoot(root, scope, scopeId), relativePath);
}
