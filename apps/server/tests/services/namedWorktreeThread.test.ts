import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { runApp, startThread } from "../support/appRun.ts";
import { gitSync } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

describe("creating a thread in a new worktree", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("checks out the requested worktree branch from the base branch", async () => {
    const { repo } = temp.gitRepo("scuttle-named-worktree-", { "app.txt": "v0\n" });
    spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({ finalText: "done" }));
    await runApp(() =>
      Effect.gen(function* () {
        const created = yield* startThread(repo, "named", "Go", {
          runtime: "worktree",
          worktreeBranch: "feat/named-checkout",
        });
        const worktreePath = created.thread.worktreePath ?? "";
        temp.track(worktreePath);

        expect(created.thread.branch).toBe("feat/named-checkout");
        expect(gitSync(worktreePath, "branch", "--show-current").trim()).toBe(
          "feat/named-checkout",
        );
      }),
    );
  });
});
