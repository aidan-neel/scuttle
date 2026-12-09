import * as NodeFS from "node:fs";

export const isLocalDirectory = (path: string): boolean => {
  try {
    return NodeFS.statSync(path).isDirectory();
  } catch {
    return false;
  }
};

export const isLocalDirectoryAsync = (path: string): Promise<boolean> =>
  NodeFS.promises.stat(path).then(
    (stats) => stats.isDirectory(),
    () => false,
  );
