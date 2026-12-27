import { expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { addWorktree } from "../../src/services/worktree/gitWorktree.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { removeDir } from "../support/removeDir.ts";

it("adds worktrees one at a time when several are requested at once", async () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-wt-serial-"));
  try {
    const repo = makeTempGitRepo(root, "repo");
    const busy = NodePath.join(root, "busy");
    const overlaps = NodePath.join(root, "overlaps");
    // Git runs this hook inside each `git worktree add`, so it sees adds that run together.
    NodeFS.writeFileSync(
      NodePath.join(repo, ".git", "hooks", "post-checkout"),
      `#!/bin/sh\nmkdir "${busy}" 2>/dev/null || echo overlap >> "${overlaps}"\nsleep 0.1\nrmdir "${busy}" 2>/dev/null\nexit 0\n`,
      { mode: 0o755 },
    );
    const names = ["a", "b", "c"];
    await Effect.runPromise(
      Effect.forEach(
        names,
        (name) =>
          addWorktree({
            repoRoot: repo,
            path: NodePath.join(root, "worktrees", name),
            checkout: { kind: "new-branch", branch: name, startPoint: "main" },
            onCancel: Effect.void,
          }),
        { concurrency: "unbounded" },
      ),
    );
    expect(names.every((n) => NodeFS.existsSync(NodePath.join(root, "worktrees", n)))).toBe(true);
    expect(NodeFS.existsSync(overlaps)).toBe(false);
  } finally {
    removeDir(root);
  }
});
