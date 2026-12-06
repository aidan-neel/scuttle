const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug", "trace"] as const;

/** Records everything written to the console, stdout, and stderr until `restore` is called. */
export const captureOutput = () => {
  const chunks: Array<string> = [];
  const originalConsole = CONSOLE_METHODS.map((method) => [method, console[method]] as const);
  const originalStdout = process.stdout.write.bind(process.stdout);
  const originalStderr = process.stderr.write.bind(process.stderr);

  for (const method of CONSOLE_METHODS) {
    console[method] = (...args: Array<unknown>) => {
      chunks.push(args.map((arg) => (typeof arg === "string" ? arg : Bun.inspect(arg))).join(" "));
    };
  }
  process.stdout.write = (chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  };
  process.stderr.write = (chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  };

  return {
    text: () => chunks.join("\n"),
    restore: () => {
      for (const [method, original] of originalConsole) console[method] = original;
      process.stdout.write = originalStdout;
      process.stderr.write = originalStderr;
    },
  };
};
