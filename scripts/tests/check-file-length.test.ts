import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const SCRIPT = NodePath.join(import.meta.dirname, "../check-file-length.ts");
const dirs: string[] = [];

const lines = (count: number) => "x\n".repeat(count);

const repoWith = (files: Readonly<Record<string, string>>) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-file-length-"));
  dirs.push(dir);
  for (const [path, contents] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(dir, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, path), contents);
  }
  Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
  Bun.spawnSync(["git", "add", "-A"], { cwd: dir });

  return dir;
};

const check = (cwd: string, max?: string) => {
  const result = Bun.spawnSync(["bun", SCRIPT, ...(max === undefined ? [] : [max])], { cwd });

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

describe("check-file-length", () => {
  it("passes when every tracked source file is within the limit", () => {
    const dir = repoWith({ "src/ok.ts": lines(479), "notes.md": lines(900) });

    expect(check(dir)).toEqual({ code: 0, stdout: "file length ok\n", stderr: "" });
  });

  it("warns about files close to the limit without failing", () => {
    const dir = repoWith({
      "src/below.ts": lines(479),
      "src/near.ts": lines(480),
      "src/full.ts": lines(500),
    });
    const result = check(dir);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe("file length ok\n");
    expect(result.stderr.trim().split("\n")).toEqual([
      "warning: src/full.ts has 500 lines, close to the max of 500.",
      "warning: src/near.ts has 480 lines, close to the max of 500.",
    ]);
  });

  it("fails on each long tracked source file and names its line count", () => {
    const dir = repoWith({ "src/long.ts": lines(501), "src/long.rs": lines(600) });
    const result = check(dir);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(
      "error: src/long.ts has 501 lines (max 500). Split it by responsibility.",
    );
    expect(result.stderr).toContain("error: src/long.rs has 600 lines (max 500).");
  });

  it("skips ignored, generated, declaration, and vendored files", () => {
    const dir = repoWith({
      ".file-length-ignore": "# grandfathered\nsrc/big.ts\n",
      "src/big.ts": lines(700),
      "src/routeTree.gen.ts": lines(700),
      "src/types.d.ts": lines(700),
      "src/generated/api.ts": lines(700),
      "vendor/lib.ts": lines(700),
    });

    expect(check(dir).code).toBe(0);
  });

  it("honors a custom limit and counts newlines like wc -l", () => {
    const dir = repoWith({ "a.sh": `${lines(10)}no trailing newline` });

    expect(check(dir, "10").code).toBe(0);
    expect(check(dir, "9").stderr).toContain("a.sh has 10 lines (max 9)");
  });
});
