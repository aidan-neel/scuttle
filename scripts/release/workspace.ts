import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { WorkspaceManifest } from "./version.ts";

export const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
export const DESKTOP_MANIFEST = "apps/desktop/package.json";

const readJsonObject = (path: string): Record<string, unknown> => {
  const raw: unknown = JSON.parse(NodeFS.readFileSync(NodePath.join(REPO_ROOT, path), "utf8"));
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${path} must contain a JSON object.`);
  }
  return Object.fromEntries(Object.entries(raw));
};

const workspacePatterns = (): readonly string[] => {
  const workspaces = readJsonObject("package.json")["workspaces"];
  if (!Array.isArray(workspaces) || !workspaces.every((entry) => typeof entry === "string")) {
    throw new Error('package.json "workspaces" must be a list of folder patterns.');
  }
  return workspaces;
};

export const workspaceManifestPaths = (): readonly string[] =>
  workspacePatterns()
    .flatMap((pattern) => [
      ...new Bun.Glob(`${pattern}/package.json`).scanSync({ cwd: REPO_ROOT, onlyFiles: true }),
    ])
    .map((path) => path.split(NodePath.sep).join("/"))
    .toSorted();

export const readWorkspaceManifests = (): readonly WorkspaceManifest[] =>
  workspaceManifestPaths().map((path) => {
    const version = readJsonObject(path)["version"];
    return { path, version: typeof version === "string" ? version : null };
  });

export const readManifestText = (path: string): string =>
  NodeFS.readFileSync(NodePath.join(REPO_ROOT, path), "utf8");

export const writeManifestText = (path: string, text: string): void => {
  NodeFS.writeFileSync(NodePath.join(REPO_ROOT, path), text);
};
