import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { initGitRepo } from "../support/gitRepo.ts";
import { removeDir } from "../support/removeDir.ts";

export const NOW_MS = Date.parse("2026-12-09T00:00:00.000Z");

const DAY_MS = 86_400_000;

export const daysAgoIso = (days: number): string => new Date(NOW_MS - days * DAY_MS).toISOString();

const git = (cwd: string, args: ReadonlyArray<string>, env: Record<string, string> = {}) => {
  const res = Bun.spawnSync(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
  });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr.toString()}`);
  return res.stdout.toString().trim();
};

export interface Fixture {
  readonly dir: string;
  readonly write: (relPath: string, content: string) => void;
  readonly commit: (message: string, daysAgo: number) => string;
  readonly dispose: () => void;
}

export const makeFixture = (options: { readonly git: boolean }): Fixture => {
  const dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ctxscan-")));
  if (options.git) initGitRepo(dir, "Scan", "scan@example.com");
  return {
    dir,
    write: (relPath, content) => {
      const abs = NodePath.join(dir, relPath);
      NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
      NodeFS.writeFileSync(abs, content);
    },
    commit: (message, daysAgo) => {
      const date = daysAgoIso(daysAgo);
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", message], {
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      });
      return NodeFS.readFileSync(
        NodePath.join(dir, ".git", "refs", "heads", "main"),
        "utf8",
      ).trim();
    },
    dispose: () => removeDir(dir),
  };
};
