const isSqliteBusy = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  typeof error.code === "string" &&
  error.code.startsWith("SQLITE_BUSY");

/**
 * Runs a write again while another connection holds the database lock past `busy_timeout`,
 * waiting between attempts without blocking the event loop.
 */
export const retryWhileBusy = async <A>(
  write: () => A,
  options: { readonly attempts: number; readonly delayMs: number },
): Promise<A> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return write();
    } catch (error) {
      if (!isSqliteBusy(error) || attempt >= options.attempts) throw error;
    }

    await Bun.sleep(options.delayMs);
  }
};
