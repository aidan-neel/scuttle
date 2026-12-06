export const isStandaloneBinaryDir = (moduleDir: string): boolean =>
  moduleDir.startsWith("/$bunfs/") || /^[A-Za-z]:\\~BUN\\/.test(moduleDir);

export const runsAsStandaloneBinary = isStandaloneBinaryDir(import.meta.dir);
