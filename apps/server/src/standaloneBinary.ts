/** True for a module inside a `bun build --compile` executable, such as the scuttle CLI. */
export const isStandaloneBinaryDir = (moduleDir: string): boolean =>
  moduleDir.startsWith("/$bunfs/") || /^[A-Za-z]:\\~BUN\\/.test(moduleDir);

export const runsAsStandaloneBinary = isStandaloneBinaryDir(import.meta.dir);
