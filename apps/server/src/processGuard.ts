const describe = (error: unknown): string =>
  error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error);

const report = (kind: string, error: unknown) => {
  try {
    process.stderr.write(`${kind}; the server keeps running: ${describe(error)}\n`);
  } catch {
    // A closed stderr leaves nowhere to report to, and throwing here would exit the server.
  }
};

/**
 * Bun exits on any unhandled rejection or uncaught exception, so one recoverable failure in a
 * fire-and-forget chain (such as SQLITE_BUSY while a turn settles) would take down every thread.
 */
export const installProcessGuard = () => {
  process.on("unhandledRejection", (reason) => report("Unhandled promise rejection", reason));
  process.on("uncaughtException", (error) => report("Uncaught exception", error));
};
