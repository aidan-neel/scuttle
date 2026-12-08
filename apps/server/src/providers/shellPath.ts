import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const MARKER = "__SCUTTLE_PATH__";
const MARKED_PATH = new RegExp(`${MARKER}(.*?)${MARKER}`, "s");
const PROBE_SCRIPT = `printf "${MARKER}%s${MARKER}" "$PATH"`;
const PROBE_TIMEOUT_MS = 1_500;
const MAX_PROBE_OUTPUT = 1_048_576;
const HYDRATED_FLAG = "SCUTTLE_PATH_HYDRATED";
const FALLBACK_SHELLS = ["/bin/zsh", "/bin/bash"];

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
];
const SYSTEM_TOOL_DIRS = ["opt/homebrew/bin", "opt/homebrew/sbin", "usr/local/bin"];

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

const newestNvmBin = (home: string): ReadonlyArray<string> => {
  const root = NodePath.join(home, ".nvm", "versions", "node");
  if (!isDirectory(root)) return [];

  const newest = NodeFS.readdirSync(root)
    .filter((name) => /^v\d+\.\d+\.\d+$/.test(name))
    .sort(Bun.semver.order)
    .at(-1);

  return newest === undefined ? [] : [NodePath.join(root, newest, "bin")];
};

const fallbackToolDirs = (home: string, systemRoot: string): ReadonlyArray<string> =>
  [
    ...USER_TOOL_DIRS.map((dir) => NodePath.join(home, dir)),
    ...newestNvmBin(home),
    ...SYSTEM_TOOL_DIRS.map((dir) => NodePath.join(systemRoot, dir)),
  ].filter(isDirectory);

const mergePaths = (...paths: ReadonlyArray<string | undefined>): string => {
  const entries = paths.flatMap((path) => path?.split(NodePath.delimiter) ?? []);

  return [...new Set(entries.filter((entry) => entry.length > 0))].join(NodePath.delimiter);
};

export const toolPath = (env: Env, options: ToolPathOptions = {}): string =>
  mergePaths(env.PATH, ...fallbackToolDirs(homeOf(env, options), options.systemRoot ?? "/"));

export const withToolPath = <Value extends string | undefined>(
  env: Readonly<Record<string, Value>>,
  options: ToolPathOptions = {},
): Record<string, Value | string> => {
  // Windows spells the variable `Path`, and GUI apps there already inherit the user's value.
  if ((options.platform ?? process.platform) === "win32") return { ...env };

  return { ...env, PATH: toolPath(env, options) };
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
  const userShell = env.SHELL?.trim();
  const attempts = [
    ...(userShell ? [{ shell: userShell, flags: "-ilc" }] : []),
    ...(options.fallbackShells ?? FALLBACK_SHELLS).map((shell) => ({ shell, flags: "-lc" })),
  ];

  for (const { shell, flags } of attempts) {
    const path = await probeShell(shell, flags, env, timeoutMs);
    if (path !== undefined) return path;
  }

  return undefined;
};

const needsLoginShell = (env: Env, platform: NodeJS.Platform, home: string): boolean => {
  if (env[HYDRATED_FLAG] !== undefined) return false;
  if (platform === "darwin") return true;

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
  env.PATH = toolPath({ ...env, PATH: mergePaths(env.PATH, loginPath) }, options);
  env[HYDRATED_FLAG] = "1";
};

let hydration: Promise<void> | undefined;

export const hydrateShellPath = (): Promise<void> => (hydration ??= hydrateEnvPath(process.env));
