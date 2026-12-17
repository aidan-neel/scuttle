import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const MARKER = "__SCUTTLE_PATH__";
const MARKED_PATH = new RegExp(`${MARKER}(.*?)${MARKER}`, "s");
const PROBE_SCRIPT = `printf "${MARKER}%s${MARKER}" "$PATH"`;
const PROBE_TIMEOUT_MS = 3_000;
const TOTAL_PROBE_BUDGET_MS = 4_500;
const MAX_PROBE_OUTPUT = 1_048_576;
const HYDRATED_FLAG = "SCUTTLE_PATH_HYDRATED";
const FALLBACK_SHELLS = ["/bin/zsh", "/bin/bash"];
const WINDOWS_MOUNT = /^\/mnt\/[a-z](\/|$)/;

const USER_TOOL_DIRS = [
  ".local/bin",
  ".claude/local",
  ".bun/bin",
  ".opencode/bin",
  ".npm-global/bin",
  ".npm/bin",
  ".volta/bin",
  ".fnm/current/bin",
  ".asdf/shims",
  ".mise/shims",
  ".local/share/mise/shims",
  "Library/pnpm",
  ".local/share/pnpm",
  ".cargo/bin",
  "bin",
  ".npm-packages/bin",
  ".yarn/bin",
  ".config/yarn/global/node_modules/.bin",
  ".antigravity/bin",
  ".antigravity/antigravity/bin",
];
const SYSTEM_TOOL_DIRS = [
  "opt/homebrew/bin",
  "opt/homebrew/sbin",
  "usr/local/bin",
  "home/linuxbrew/.linuxbrew/bin",
  "home/linuxbrew/.linuxbrew/sbin",
];

const WINDOWS_TOOL_DIRS = [
  { base: "APPDATA", dir: "npm" },
  { base: "LOCALAPPDATA", dir: "pnpm" },
  { base: "LOCALAPPDATA", dir: "devin/cli/bin" },
  { base: "USERPROFILE", dir: ".local/bin" },
  { base: "USERPROFILE", dir: ".bun/bin" },
  { base: "USERPROFILE", dir: ".cargo/bin" },
  { base: "USERPROFILE", dir: ".opencode/bin" },
  { base: "USERPROFILE", dir: ".volta/bin" },
  { base: "USERPROFILE", dir: "scoop/shims" },
] as const;

type Env = Readonly<Record<string, string | undefined>>;

export interface ToolPathOptions {
  readonly userHome?: string;
  readonly systemRoot?: string;
  readonly platform?: NodeJS.Platform;
}

export interface ShellProbeOptions {
  readonly timeoutMs?: number;
  readonly fallbackShells?: ReadonlyArray<string>;
}

const homeOf = (env: Env, options: ToolPathOptions): string =>
  options.userHome ?? (env.HOME || NodeOS.homedir());

const isDirectory = (path: string): boolean => {
  try {
    return NodeFS.statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const versionedBins = (roots: ReadonlyArray<string>, bin: string): ReadonlyArray<string> =>
  roots
    .filter(isDirectory)
    .flatMap((root) =>
      NodeFS.readdirSync(root)
        .filter((version) => /^v\d+\.\d+\.\d+$/.test(version))
        .map((version) => ({ version, path: NodePath.join(root, version, bin) })),
    )
    .sort((left, right) => Bun.semver.order(right.version, left.version))
    .map(({ path }) => path);

const allNvmBins = (home: string): ReadonlyArray<string> =>
  versionedBins([NodePath.join(home, ".nvm", "versions", "node")], "bin");

const allFnmBins = (home: string): ReadonlyArray<string> =>
  versionedBins(
    [".fnm", ".local/share/fnm"].map((dir) => NodePath.join(home, dir, "node-versions")),
    "installation/bin",
  );

const unixToolDirs = (home: string, systemRoot: string): ReadonlyArray<string> => [
  ...USER_TOOL_DIRS.map((dir) => NodePath.join(home, dir)),
  ...allNvmBins(home),
  ...allFnmBins(home),
  ...SYSTEM_TOOL_DIRS.map((dir) => NodePath.join(systemRoot, dir)),
];

// Windows env names are case-insensitive, but a copied env object is not.
const windowsValue = (env: Env, name: string): string | undefined =>
  Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1];

const windowsToolDirs = (env: Env): ReadonlyArray<string> =>
  WINDOWS_TOOL_DIRS.flatMap(({ base, dir }) => {
    const root = windowsValue(env, base);

    return root ? [NodePath.join(root, dir)] : [];
  });

const isWsl = (env: Env): boolean => Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP);

const mergePaths = (delimiter: string, ...paths: ReadonlyArray<string | undefined>): string => {
  const entries = paths.flatMap((path) => path?.split(delimiter) ?? []);

  return [...new Set(entries.filter((entry) => entry.length > 0))].join(delimiter);
};

const linuxFirst = (path: string): string => {
  const entries = path.split(":");
  const native = entries.filter((entry) => !WINDOWS_MOUNT.test(entry));
  const interop = entries.filter((entry) => WINDOWS_MOUNT.test(entry));

  return [...native, ...interop].join(":");
};

const pathKeys = (env: Env): ReadonlyArray<string> =>
  Object.keys(env).filter((key) => key.toUpperCase() === "PATH");

export const toolPath = (env: Env, options: ToolPathOptions = {}): string => {
  if ((options.platform ?? process.platform) === "win32") {
    // Later keys are overrides added on top of the inherited `Path`, so they are searched first.
    const current = pathKeys(env).toReversed();

    return mergePaths(
      ";",
      ...current.map((key) => env[key]),
      ...windowsToolDirs(env).filter(isDirectory),
    );
  }

  const fallbacks = unixToolDirs(homeOf(env, options), options.systemRoot ?? "/");
  const merged = mergePaths(":", env.PATH, ...fallbacks.filter(isDirectory));

  return isWsl(env) ? linuxFirst(merged) : merged;
};

export const withToolPath = <Value extends string | undefined>(
  env: Readonly<Record<string, Value>>,
  options: ToolPathOptions = {},
): Record<string, Value | string> => {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") return { ...env, PATH: toolPath(env, options) };

  const keys = pathKeys(env);
  const others = Object.entries(env).filter(([key]) => !keys.includes(key));

  return { ...Object.fromEntries(others), [keys[0] ?? "Path"]: toolPath(env, options) };
};

export const parseShellPath = (output: string): string | undefined => {
  const marked = MARKED_PATH.exec(output)?.[1] ?? "";
  const entries = marked.split(":").filter((entry) => entry.startsWith("/"));

  return entries.length === 0 ? undefined : entries.join(":");
};

const readMarkedPath = async (reader: {
  readonly read: () => Promise<{ readonly done: boolean; readonly value?: Uint8Array | undefined }>;
}) => {
  const decoder = new TextDecoder();
  let output = "";
  while (output.length < MAX_PROBE_OUTPUT) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
    const path = parseShellPath(output);
    if (path !== undefined) return path;
  }

  return undefined;
};

const probeShell = async (
  shell: string,
  flags: string,
  env: Env,
  timeoutMs: number,
): Promise<string | undefined> => {
  let proc: Bun.Subprocess<"ignore", "pipe", "ignore">;
  try {
    // Detached so an interactive shell cannot take over our terminal, and so the whole group
    // can be killed when something an rc file started keeps stdout open.
    proc = Bun.spawn([shell, flags, PROBE_SCRIPT], {
      env: { ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      detached: true,
    });
  } catch {
    return undefined;
  }

  const reader = proc.stdout.getReader();
  const deadline = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => deadline.resolve(undefined), timeoutMs);
  try {
    return await Promise.race([readMarkedPath(reader), deadline.promise]);
  } finally {
    clearTimeout(timer);
    try {
      process.kill(-proc.pid, "SIGKILL");
    } catch {
      proc.kill("SIGKILL");
    }
    void reader.cancel();
  }
};

export const readLoginShellPath = async (
  env: Env,
  options: ShellProbeOptions = {},
): Promise<string | undefined> => {
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const totalBudgetMs =
    options.timeoutMs === undefined ? TOTAL_PROBE_BUDGET_MS : Math.max(timeoutMs * 2, timeoutMs);
  const deadline = Date.now() + totalBudgetMs;
  const userShell = env.SHELL?.trim();
  // Ubuntu's ~/.bashrc returns early unless the shell is interactive.
  const attempts = [
    ...(userShell ? [{ shell: userShell, flags: "-ilc" }] : []),
    ...(options.fallbackShells ?? FALLBACK_SHELLS).flatMap((shell) => [
      ...(shell === userShell ? [] : [{ shell, flags: "-ilc" }]),
      { shell, flags: "-lc" },
    ]),
  ];

  for (const { shell, flags } of attempts) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return undefined;
    const path = await probeShell(shell, flags, env, Math.min(timeoutMs, remaining));
    if (path !== undefined) return path;
  }

  return undefined;
};

const needsLoginShell = (env: Env, platform: NodeJS.Platform, home: string): boolean => {
  if (env[HYDRATED_FLAG] !== undefined) return false;
  if (platform === "darwin" || env.SCUTTLE_HYDRATE_SHELL_PATH === "1" || isWsl(env)) return true;

  return !(env.PATH ?? "").split(":").some((entry) => entry.startsWith(`${home}/`));
};

export const hydrateEnvPath = async (
  env: Record<string, string | undefined>,
  options: ToolPathOptions & ShellProbeOptions = {},
): Promise<void> => {
  const platform = options.platform ?? process.platform;
  if (platform === "win32") return;

  const home = homeOf(env, options);
  const loginPath = needsLoginShell(env, platform, home)
    ? await readLoginShellPath(env, options)
    : undefined;
  // Login-shell PATH goes first so user-managed runtimes (nvm, fnm, mise) beat stale /usr/bin copies.
  env.PATH = toolPath({ ...env, PATH: mergePaths(":", loginPath, env.PATH) }, options);
  env[HYDRATED_FLAG] = "1";
};

let hydration: Promise<void> | undefined;

export const hydrateShellPath = (): Promise<void> =>
  (hydration ??= hydrateEnvPath(process.env).catch((error) => {
    process.stderr.write(`Scuttle could not read the login shell PATH: ${String(error)}\n`);
  }));
