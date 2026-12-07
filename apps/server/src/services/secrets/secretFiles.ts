import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";

const SECRET_FILE_NAME = /^[0-9a-f]{32}$/;

export const writeSecretFile = async (dir: string, name: string, value: string) => {
  await NodeFS.mkdir(dir, { recursive: true, mode: 0o700 });
  await NodeFS.chmod(dir, 0o700);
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
