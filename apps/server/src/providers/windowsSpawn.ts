import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface SpawnTarget {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

const BATCH_LAUNCHER = /\.(?:cmd|bat)$/i;

export const isBatchLauncher = (command: string): boolean => BATCH_LAUNCHER.test(command);

// npm's cmd-shim launcher ends by running its package script with node, or its native program:
//   "%_prog%"  "%dp0%\node_modules\<pkg>\bin\<name>.js" %*
//   "%dp0%\node_modules\<pkg>\bin\<name>.exe"   %*
const NPM_SHIM_ENTRY = /"%dp0%\\?(node_modules\\[^"\r\n]+?\.(?:js|exe))"/i;

const segments = (path: string): string[] => path.split(/[\\/]+/).filter(Boolean);

const readLauncher = (path: string): string | undefined => {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

const unwrapNpmShim = (launcher: string, directory: string): SpawnTarget | undefined => {
  const entry = NPM_SHIM_ENTRY.exec(launcher)?.[1];
  if (!entry) return undefined;

  const script = NodePath.join(directory, ...segments(entry));
  if (!NodeFS.existsSync(script)) return undefined;
  if (/\.exe$/i.test(script)) return { command: script, args: [] };

  const bundledNode = NodePath.join(directory, "node.exe");
  return {
    command: NodeFS.existsSync(bundledNode) ? bundledNode : "node",
    args: [script],
  };
};

/**
 * Turns a Windows `.cmd`/`.bat` launcher into the program it runs. cmd.exe cannot carry an
 * argument like Muse's `-c reasoning_effort="high"` without a refusal or an injection risk, so an
 * npm shim is run as `node <script>`, or as the native program it wraps, instead. Anything else
 * stays as configured.
 */
export const resolveSpawnTarget = (
  command: string,
  args: ReadonlyArray<string>,
  platform: NodeJS.Platform = process.platform,
): SpawnTarget => {
  if (platform !== "win32" || !isBatchLauncher(command)) return { command, args };

  const launcher = readLauncher(command);
  if (launcher === undefined) return { command, args };

  const unwrapped = unwrapNpmShim(launcher, NodePath.dirname(command));
  return unwrapped
    ? { command: unwrapped.command, args: [...unwrapped.args, ...args] }
    : { command, args };
};
