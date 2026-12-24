import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { describeSetupFailure, runSetupScript } from "../../src/services/worktree/gitWorktree.ts";
import { findGitShell, MISSING_SHELL_MESSAGE } from "../../src/services/worktree/posixShell.ts";
import { IS_WINDOWS } from "../support/platform.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const fakeGitInstall = (...shells: ReadonlyArray<string>) => {
  const root = NodePath.join(temp.make("scuttle-git-install-"), "Apps", "Git");
  const execPath = NodePath.join(root, "mingw64", "libexec", "git-core");
  NodeFS.mkdirSync(execPath, { recursive: true });
  for (const shell of shells) {
    const path = NodePath.join(root, shell);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, "");
  }
  return { root, execPath };
};

describe("findGitShell", () => {
  it("finds the shell of a Git install in any folder from its exec path", () => {
    const { root, execPath } = fakeGitInstall("usr/bin/sh.exe", "bin/sh.exe");

    expect(findGitShell(execPath)).toBe(NodePath.join(root, "usr/bin/sh.exe"));
  });

  it("falls back to the launcher when the install has no usr/bin shell", () => {
    const { root, execPath } = fakeGitInstall("bin/sh.exe");

    expect(findGitShell(execPath)).toBe(NodePath.join(root, "bin/sh.exe"));
  });

  it("returns null when no parent folder holds a shell", () => {
    const { execPath } = fakeGitInstall();

    expect(findGitShell(execPath)).toBeNull();
  });
});

describe("a worktree setup script", () => {
  const originalPath = process.env.PATH;
  afterEach(() => {
    process.env.PATH = originalPath;
  });

  const setup = (script: string) => {
    const dir = temp.make("scuttle-setup-");
    return Effect.runPromise(runSetupScript({ projectRoot: dir, worktreePath: dir, script }));
  };

  it("says what is missing when the machine has no POSIX shell", async () => {
    process.env.PATH = temp.make("scuttle-empty-path-");

    const result = await setup("echo hi");

    expect(result).toMatchObject({
      exitCode: null,
      timedOut: false,
      output: MISSING_SHELL_MESSAGE,
    });
    expect(describeSetupFailure(result)).toContain("could not start");
  });

  it.skipIf(!IS_WINDOWS)("runs in Git's own shell when only git is on PATH", async () => {
    const git = Bun.which("git");
    if (git === null) throw new Error("This test needs git on PATH.");
    process.env.PATH = NodePath.dirname(git);

    const result = await setup("echo from-sh");

    expect(result).toMatchObject({ exitCode: 0, output: "from-sh" });
  });
});
