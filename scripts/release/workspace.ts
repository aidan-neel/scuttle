import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  readCargoPackageVersion,
  setCargoLockVersion,
  setCargoPackageVersion,
  setManifestVersion,
  type WorkspaceManifest,
} from "./version.ts";

export const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
export const DESKTOP_MANIFEST = "apps/desktop/package.json";
export const TAURI_CONFIG = "apps/desktop/src-tauri/tauri.conf.json";
export const TAURI_CARGO_MANIFEST = "apps/desktop/src-tauri/Cargo.toml";
const CARGO_LOCK = "Cargo.lock";
const TAURI_CRATE = "scuttle-desktop";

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

export const releaseVersionPaths = (): readonly string[] => [
  ...workspaceManifestPaths(),
  TAURI_CONFIG,
  TAURI_CARGO_MANIFEST,
];

const readVersion = (path: string): string | null => {
  if (!NodeFS.existsSync(NodePath.join(REPO_ROOT, path))) return null;
  if (path.endsWith(".toml")) return readCargoPackageVersion(readManifestText(path));
  const version = readJsonObject(path)["version"];
  return typeof version === "string" ? version : null;
};

export const readWorkspaceManifests = (): readonly WorkspaceManifest[] =>
  releaseVersionPaths().map((path) => ({ path, version: readVersion(path) }));

export const readManifestText = (path: string): string =>
  NodeFS.readFileSync(NodePath.join(REPO_ROOT, path), "utf8");

export const writeReleaseVersion = (path: string, version: string): void => {
  const text = readManifestText(path);
  const next = path.endsWith(".toml")
    ? setCargoPackageVersion(text, version)
    : setManifestVersion(text, version);
  NodeFS.writeFileSync(NodePath.join(REPO_ROOT, path), next);
  if (readVersion(path) !== version) {
    throw new Error(`${path} still does not read as version ${version} after the update.`);
  }
};

/** Keeps Cargo.lock in step with the Tauri crate's version, so `--locked` builds still pass. */
export const writeCargoLockVersion = (version: string): void => {
  const lock = setCargoLockVersion(readManifestText(CARGO_LOCK), TAURI_CRATE, version);
  NodeFS.writeFileSync(NodePath.join(REPO_ROOT, CARGO_LOCK), lock);
};
