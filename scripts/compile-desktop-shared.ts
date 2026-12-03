import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
export const DESKTOP_DIR = NodePath.join(REPO_ROOT, "apps/desktop");
export const REPO_ARTIFACTS_DIR = NodePath.join(DESKTOP_DIR, "artifacts");

export const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

export const runChecked = async (
  cmd: readonly string[],
  options: {
    readonly cwd: string;
    readonly stdin?: "ignore" | "inherit";
    readonly env?: Record<string, string | undefined>;
  },
): Promise<void> => {
  const proc = Bun.spawn([...cmd], {
    cwd: options.cwd,
    ...(options.env === undefined ? {} : { env: options.env }),
    stdin: options.stdin ?? "ignore",
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    throw new Error(`Command failed (${exitCode}): ${cmd.join(" ")}`);
  }
};

export const readGitShortCommit = async (): Promise<string | null> => {
  try {
    const proc = Bun.spawn(["git", "rev-parse", "--short", "HEAD"], {
      cwd: REPO_ROOT,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    if (exitCode !== 0) return null;
    const sha = stdout.trim();
    return sha.length > 0 ? sha : null;
  } catch {
    return null;
  }
};

export const rmWithRetry = async (targetPath: string, attempts = 6): Promise<void> => {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (!NodeFS.existsSync(targetPath)) return;
    try {
      NodeFS.rmSync(targetPath, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === attempts) throw error;
      await Bun.sleep(250 * attempt);
    }
  }
};

export const replaceDirCleanly = async (sourceDir: string, targetDir: string): Promise<void> => {
  const parentDir = NodePath.dirname(targetDir);
  NodeFS.mkdirSync(parentDir, { recursive: true });
  const nextDir = `${targetDir}.next`;
  await rmWithRetry(nextDir);
  NodeFS.cpSync(sourceDir, nextDir, { recursive: true, force: true });
  await rmWithRetry(targetDir);
  try {
    NodeFS.renameSync(nextDir, targetDir);
  } catch {
    NodeFS.cpSync(nextDir, targetDir, { recursive: true, force: true });
    await rmWithRetry(nextDir);
  }
};
