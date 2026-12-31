import { describe, expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TreeBinding } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { runCommand } from "../../src/services/gitForge/processRunner.ts";
import { planProof } from "../../src/services/review/proof/proofCommands.ts";
import { runProofCheck } from "../../src/services/review/proof/proofRunner.ts";
import {
  findProofCheckout,
  proofFreshness,
  readTreeBinding,
} from "../../src/services/review/proof/treeBinding.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const git = (cwd: string, ...args: string[]) => {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid"];
  const result = Bun.spawnSync(["git", ...identity, "-c", "commit.gpgsign=false", ...args], {
    cwd,
  });
  if (result.exitCode) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
};

describe("proof binding", () => {
  const temp = useTempDirs();
  const bind = async (repo: string): Promise<TreeBinding> => {
    const binding = await Effect.runPromise(readTreeBinding(runCommand, repo));
    if (!binding) throw new Error("No binding.");
    return binding;
  };

  it("goes stale on an edit, a new file or a commit, and recovers when the edit is undone", async () => {
    const { repo } = temp.gitRepo("proof-binding-", { "a.ts": "one\n" });
    const bound = await bind(repo);
    const now = async () => proofFreshness(bound, await bind(repo));
    expect(bound.dirty).toBe(false);
    expect(bound.headSha).toBe(git(repo, "rev-parse", "HEAD"));
    expect(await now()).toEqual({ kind: "current" });

    writeFileSync(join(repo, "a.ts"), "two\n");
    expect(await now()).toEqual({ kind: "stale", reason: "worktree" });
    writeFileSync(join(repo, "a.ts"), "one\n");
    expect(await now()).toEqual({ kind: "current" });

    writeFileSync(join(repo, "new.ts"), "x\n");
    const withNewFile = await bind(repo);
    expect(await now()).toEqual({ kind: "stale", reason: "worktree" });
    writeFileSync(join(repo, "new.ts"), "y\n");
    expect(proofFreshness(withNewFile, await bind(repo)).kind).toBe("stale");

    git(repo, "add", ".");
    git(repo, "commit", "-m", "next");
    expect(await now()).toEqual({ kind: "stale", reason: "commit" });
    expect(proofFreshness(bound, null)).toEqual({ kind: "stale", reason: "missing" });
  });

  it("does not depend on whether an edit is staged", async () => {
    const { repo } = temp.gitRepo("proof-staged-", { "a.ts": "one\n" });
    writeFileSync(join(repo, "a.ts"), "two\n");
    const unstaged = await bind(repo);
    git(repo, "add", "a.ts");
    expect(proofFreshness(unstaged, await bind(repo))).toEqual({ kind: "current" });
  });

  it("finds a branch in the worktree that has it checked out", async () => {
    const { root, repo } = temp.gitRepo("proof-checkout-", { "a.ts": "one\n" });
    const other = join(root, "feature");
    git(repo, "worktree", "add", "-b", "feature", other);
    writeFileSync(join(other, "a.ts"), "two\n");
    git(other, "commit", "-am", "feature");
    git(repo, "branch", "parked", "feature");
    const find = (headRef: string) =>
      Effect.runPromise(
        findProofCheckout(runCommand, repo, { kind: "branch", baseRef: "main", headRef }),
      );
    expect(await find("feature")).toEndWith("/feature");
    expect(await find("missing")).toBeNull();
    git(repo, "worktree", "remove", other);
    expect(await find("parked")).toBeNull();
  });
});

describe("planProof", () => {
  const temp = useTempDirs();
  const project = (files: Readonly<Record<string, unknown>>) => {
    const root = temp.make("proof-plan-");
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), typeof body === "string" ? body : JSON.stringify(body));
    }
    return root;
  };

  it("uses the project's own scripts, with a root script covering its packages", () => {
    const root = project({
      "bun.lock": "",
      "package.json": { scripts: { typecheck: "tsc", test: "echo no test specified" } },
      "apps/web/package.json": { scripts: { typecheck: "tsc", test: "bun test" } },
    });
    expect(planProof(root, ["apps/web/src/a.ts"])).toEqual({
      kind: "checks",
      checks: [
        { kind: "typecheck", directory: ".", command: "bun run typecheck" },
        { kind: "test", directory: "apps/web", command: "bun run test" },
      ],
    });
  });

  it("says why there is nothing to run", () => {
    expect(planProof(project({ "README.md": "hi" }), [])).toEqual({
      kind: "unavailable",
      reason: "no-checks",
    });
    const uninstalled = project({
      "package.json": { scripts: { test: "vitest run" }, devDependencies: { vitest: "1" } },
    });
    expect(planProof(uninstalled, [])).toEqual({ kind: "unavailable", reason: "no-dependencies" });
    expect(planProof(join(uninstalled, "gone"), [])).toEqual({
      kind: "unavailable",
      reason: "no-worktree",
    });
  });

  it("knows the usual commands of other toolchains", () => {
    const plan = planProof(project({ "go.mod": "module demo" }), []);
    expect(plan.kind === "checks" && plan.checks.map((check) => check.command)).toEqual([
      "go build ./...",
      "go vet ./...",
      "go test ./...",
    ]);
  });
});

describe("runProofCheck", () => {
  const temp = useTempDirs();
  const run = (command: string) =>
    Effect.runPromise(
      runProofCheck(temp.make("proof-run-"), { kind: "test", directory: ".", command }),
    );

  it("keeps the exit status and the output it saw", async () => {
    expect(await run("echo all good")).toMatchObject({
      status: "passed",
      exitCode: 0,
      excerpt: "all good",
    });
    const failed = await run("echo broke >&2 && exit 3");
    expect(failed).toMatchObject({ status: "failed", exitCode: 3 });
    expect(failed.excerpt).toContain("broke");
  });
});
