import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const LOCKFILES = [
  "bun.lock",
  "bun.lockb",
  "pnpm-lock.yaml",
  "yarn.lock",
  "package-lock.json",
  "npm-shrinkwrap.json",
] as const;
type Lockfile = (typeof LOCKFILES)[number];

// These can make an install run code, so an install runs scripts only when they match the main checkout.
const INSTALL_CONFIG = [
  "package.json",
  ".pnpmfile.cjs",
  ".yarnrc.yml",
  ".yarnrc",
  ".npmrc",
  "bunfig.toml",
];

export interface DependencyGroup {
  /** Relative to the checkout, "." for its root. */
  readonly directory: string;
  readonly lockfile: Lockfile;
  readonly folders: ReadonlyArray<string>;
}

const findLockfile = (
  root: string,
  folder: string,
): { readonly directory: string; readonly lockfile: Lockfile } | null => {
  let directory = NodePath.posix.dirname(folder);
  for (;;) {
    const lockfile = LOCKFILES.find((name) =>
      NodeFS.existsSync(NodePath.join(root, directory, name)),
    );
    if (lockfile !== undefined) return { directory, lockfile };
    if (directory === ".") return null;
    directory = NodePath.posix.dirname(directory);
  }
};

/** Groups the main checkout's `node_modules` folders by the lockfile that produced them. */
export const groupByLockfile = (
  root: string,
  folders: ReadonlyArray<string>,
): ReadonlyArray<DependencyGroup> => {
  const groups = new Map<string, DependencyGroup>();
  for (const folder of folders) {
    if (!NodeFS.lstatSync(NodePath.join(root, folder)).isDirectory()) continue;
    const owner = findLockfile(root, folder);
    if (owner === null) continue;
    const known = groups.get(owner.directory);
    groups.set(owner.directory, { ...owner, folders: [...(known?.folders ?? []), folder] });
  }
  return [...groups.values()].sort((a, b) => a.directory.localeCompare(b.directory));
};

const readOrNull = (path: string): Buffer | null => {
  try {
    return NodeFS.readFileSync(path);
  } catch {
    return null;
  }
};

const sameFile = (left: string, right: string): boolean => {
  const [a, b] = [readOrNull(left), readOrNull(right)];
  return a === null || b === null ? a === b : a.equals(b);
};

export const compareGroup = (
  root: string,
  worktree: string,
  group: DependencyGroup,
): {
  readonly hasLockfile: boolean;
  readonly sameLockfile: boolean;
  readonly sameConfig: boolean;
} => {
  const same = (name: string) =>
    sameFile(
      NodePath.join(root, group.directory, name),
      NodePath.join(worktree, group.directory, name),
    );
  return {
    hasLockfile: NodeFS.existsSync(NodePath.join(worktree, group.directory, group.lockfile)),
    sameLockfile: same(group.lockfile),
    sameConfig: INSTALL_CONFIG.every(same),
  };
};

const readFolder = (path: string): ReadonlyArray<string> => {
  try {
    return NodeFS.readdirSync(path);
  } catch {
    return [];
  }
};

/** Copying an absolute link into the main checkout would share its packages with the worktree. */
export const linksToAbsolutePath = (folder: string): boolean =>
  readFolder(folder)
    .flatMap((name) =>
      name.startsWith("@")
        ? readFolder(NodePath.join(folder, name)).map((scoped) => NodePath.join(name, scoped))
        : [name],
    )
    .some((name) => {
      const path = NodePath.join(folder, name);
      return (
        NodeFS.lstatSync(path).isSymbolicLink() && NodePath.isAbsolute(NodeFS.readlinkSync(path))
      );
    });

export const cloneCommand = (
  platform: NodeJS.Platform,
  source: string,
  target: string,
): ReadonlyArray<string> | null => {
  if (platform === "darwin") return ["cp", "-cRp", source, target];
  if (platform === "linux") return ["cp", "-a", "--reflink=auto", source, target];
  return null;
};

export const installCommand = (
  lockfile: Lockfile,
  options: { readonly isYarnBerry: boolean; readonly runScripts: boolean },
): ReadonlyArray<string> => {
  const noScripts = options.runScripts ? [] : ["--ignore-scripts"];
  switch (lockfile) {
    case "bun.lock":
    case "bun.lockb":
      return ["bun", "install", "--frozen-lockfile", ...noScripts];
    case "pnpm-lock.yaml":
      return [
        "pnpm",
        "install",
        "--frozen-lockfile",
        ...noScripts,
        ...(options.runScripts ? [] : ["--ignore-pnpmfile"]),
      ];
    case "yarn.lock":
      return options.isYarnBerry
        ? ["yarn", "install", "--immutable", ...(options.runScripts ? [] : ["--mode=skip-build"])]
        : ["yarn", "install", "--frozen-lockfile", ...noScripts];
    case "package-lock.json":
    case "npm-shrinkwrap.json":
      return ["npm", "ci", ...noScripts];
  }
};

export const isYarnBerryLockfile = (path: string): boolean =>
  readOrNull(path)?.includes("__metadata:") ?? false;
