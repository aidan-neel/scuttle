export const runTogether = async (commands: ReadonlyArray<ReadonlyArray<string>>) => {
  // `bun --filter` does not forward signals, so each command gets its own process group to kill.
  const children = commands.map((cmd) =>
    Bun.spawn([...cmd], { stdout: "inherit", stderr: "inherit", stdin: "ignore", detached: true }),
  );

  const shutdown = () => {
    for (const child of children) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
      }
    }
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  const exitCode = await Promise.race(children.map((child) => child.exited));
  shutdown();
  process.exit(exitCode);
};
