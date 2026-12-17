import { execFile } from "node:child_process";
import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import { promisify } from "node:util";

const SECRET_FILE_NAME = /^[0-9a-f]{32}$/;

const run = promisify(execFile);
const systemDir = NodePath.join(process.env.SystemRoot ?? "C:\\Windows", "System32");

export const prepareSecretDirectory = async (dir: string) => {
  await NodeFS.mkdir(dir, { recursive: true, mode: 0o700 });
  if (!(await NodeFS.lstat(dir)).isDirectory()) throw new Error("Invalid secret directory.");
  await NodeFS.chmod(dir, 0o700);
  if (process.platform !== "win32") return;

  const options = { windowsHide: true, timeout: 5000 };
  const { stdout } = await run(
    NodePath.join(systemDir, "whoami.exe"),
    ["/user", "/fo", "csv", "/nh"],
    options,
  );
  const sid = stdout.match(/S-1-\d+(?:-\d+)+/)?.[0];
  if (!sid) throw new Error("Cannot determine the Windows account.");

  await run(
    NodePath.join(systemDir, "icacls.exe"),
    [dir, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`],
    options,
  );
};

export const writeSecretFile = async (dir: string, name: string, value: string) => {
  await prepareSecretDirectory(dir);
  const file = NodePath.join(dir, name);
  // "wx" never follows or replaces an existing path.
  const handle = await NodeFS.open(file, "wx", 0o600);
  try {
    await handle.writeFile(value, "utf8");
  } finally {
    await handle.close();
  }

  return file;
};

export const removeSecretFile = (file: string) => NodeFS.rm(file, { force: true });

export const sweepSecretFiles = async (
  dir: string,
  shouldRemove: (modifiedAtMs: number) => boolean,
): Promise<number> => {
  const names = await NodeFS.readdir(dir).catch(() => []);
  let removed = 0;
  for (const name of names) {
    if (!SECRET_FILE_NAME.test(name)) continue;
    const file = NodePath.join(dir, name);
    const stat = await NodeFS.stat(file).catch(() => null);
    if (stat === null || !shouldRemove(stat.mtimeMs)) continue;
    await NodeFS.rm(file, { force: true });
    removed += 1;
  }

  return removed;
};
