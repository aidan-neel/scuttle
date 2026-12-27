import { describe, expect, it } from "bun:test";
import {
  briefPaths,
  pathsMissingFromWorktree,
  uncommittedWorkWarnings,
  unseenChanges,
} from "../../src/services/agent/delegationBriefPaths.ts";
import * as NodePath from "node:path";

describe("delegation brief paths", () => {
  it("extracts relative file paths and skips URLs, absolute and parent paths", () => {
    const brief =
      "Edit `apps/web/src/routes/agents.$agentId.tsx` and src/a.ts. See https://x.dev/docs/page.html, /etc/ssl/cert.pem and ../outside/file.ts.";
    expect(briefPaths(brief)).toEqual(["apps/web/src/routes/agents.$agentId.tsx", "src/a.ts"]);
  });

  it("reports only paths that a source checkout has and the worktree lacks", () => {
    const present = new Set(
      ["/main/src/new.ts", "/main/src/old.ts", "/tree/src/old.ts"].map(NodePath.normalize),
    );
    expect(
      pathsMissingFromWorktree({
        brief: "Test src/new.ts, src/old.ts and create src/planned.ts",
        sources: ["/main"],
        worktreePath: "/tree",
        exists: (path) => present.has(path),
      }),
    ).toEqual(["src/new.ts"]);
  });

  it("never suggests committing and stays quiet for a clean checkout", () => {
    const base = "origin/main, commit abc1234";
    const clean = { checkout: "/main", unseen: [], base, missing: [] };
    expect(uncommittedWorkWarnings(clean)).toEqual([]);
    const warnings = uncommittedWorkWarnings({
      ...clean,
      unseen: ["a.ts"],
      missing: ["src/new.ts"],
    });
    expect(warnings.map((w) => w.code)).toEqual(["brief_files_missing", "uncommitted_changes"]);
    expect(warnings[0]?.message).toContain("src/new.ts");
    expect(warnings[1]?.message).toContain("/main has uncommitted changes (a.ts)");
    expect(warnings[1]?.message).toContain(
      "starts from origin/main, commit abc1234 and cannot see them",
    );
    for (const { message } of warnings) {
      expect(message).toContain("Do not commit, copy, or push uncommitted work");
      expect(message).not.toContain("Commit them first");
    }
  });

  it("ignores an untracked file the setup script also wrote in the fresh worktree", () => {
    const own = [
      { path: ".setup-ok", untracked: true },
      { path: "src/new.ts", untracked: true },
      { path: "bun.lock", untracked: false },
    ];
    const fresh = [
      { path: ".setup-ok", untracked: true },
      { path: "bun.lock", untracked: false },
    ];
    expect(unseenChanges(own, fresh)).toEqual(["src/new.ts", "bun.lock"]);
  });
});
