import { describe, expect, it } from "bun:test";
import * as NodePath from "node:path";

const GUARD = NodePath.join(import.meta.dir, "../src/processGuard.ts");

const runChild = async (body: string) => {
  const script = [
    `import { installProcessGuard } from ${JSON.stringify(GUARD)};`,
    "installProcessGuard();",
    body,
    `setTimeout(() => { process.stdout.write("alive\\n"); process.exit(0); }, 200);`,
  ].join("\n");
  const child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
};

describe("installProcessGuard", () => {
  it("keeps the process alive and logs the stack when a promise rejection goes unhandled", async () => {
    const result = await runChild(`void Promise.reject(new Error("database is locked"));`);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("alive");
    expect(result.stderr).toContain("Unhandled promise rejection");
    expect(result.stderr).toContain("database is locked");
  });

  it("keeps the process alive and logs the stack when a callback throws", async () => {
    const result = await runChild(`setTimeout(() => { throw new Error("timer blew up"); }, 10);`);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("alive");
    expect(result.stderr).toContain("Uncaught exception");
    expect(result.stderr).toContain("timer blew up");
  });
});
