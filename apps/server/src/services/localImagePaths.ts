import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const IMAGE_EXTENSION = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const SENSITIVE_SEGMENTS = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".azure",
  ".kube",
  ".docker",
  ".password-store",
  ".netrc",
]);

export interface LocalImageRootsInput {
  readonly cwd: string;
  readonly worktreePath?: string | undefined;
  readonly projectPath?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly homeDir: string;
  readonly tmpDir: string;
}

/** Directories a thread's replies may show images from. */
export const localImageRoots = (input: LocalImageRootsInput): ReadonlyArray<string> =>
  [
    input.cwd,
    input.worktreePath,
    input.projectPath,
    input.tmpDir,
    input.dataDir,
    NodePath.join(input.homeDir, "scratchpad"),
    NodePath.join(input.homeDir, ".scuttle"),
  ].flatMap((root) => (root ? [root] : []));

const realpathOrNull = (path: string): string | null => {
  try {
    return NodeFS.realpathSync(path);
  } catch {
    return null;
  }
};

export const realRoots = (roots: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(roots.map(realpathOrNull).filter((root) => root !== null)),
];

const decodePercent = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const localCandidates = (target: string, cwd: string): ReadonlyArray<string> => {
  if (target.length === 0 || target.startsWith("//") || target.startsWith("/api/attachments/")) {
    return [];
  }
  if (/^file:/i.test(target)) {
    try {
      return [NodeURL.fileURLToPath(target)];
    } catch {
      return [];
    }
  }
  const isWindowsPath = NodePath.sep === "\\" && /^[a-z]:[\\/]/i.test(target);
  if (URL_SCHEME.test(target) && !isWindowsPath) return [];
  return [...new Set([target, decodePercent(target)])].map((path) => NodePath.resolve(cwd, path));
};

const isSensitive = (path: string): boolean => {
  const segments = path.split(/[\\/]/);
  const name = segments.at(-1) ?? "";
  return name.startsWith(".env") || segments.some((segment) => SENSITIVE_SEGMENTS.has(segment));
};

const isInside = (path: string, roots: ReadonlyArray<string>): boolean =>
  roots.some((root) => path.startsWith(`${root}${NodePath.sep}`));

/**
 * Resolves a Markdown image target to a real image path inside one of `roots`, which must
 * already be real paths. Symlinks are followed before the containment check.
 */
export const resolveLocalImagePath = (
  target: string,
  cwd: string,
  roots: ReadonlyArray<string>,
): string | null => {
  for (const candidate of localCandidates(target, cwd)) {
    if (candidate.includes("\0")) continue;
    const real = realpathOrNull(candidate);
    if (real === null || !IMAGE_EXTENSION.test(real)) continue;
    if (isSensitive(real) || !isInside(real, roots)) continue;
    return real;
  }
  return null;
};
