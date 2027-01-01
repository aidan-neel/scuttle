import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import type { WorktreeSlot } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { copyIncludedFiles } from "../../../src/services/worktree/includeFiles.ts";
import { gitSync, makeTempGitRepo } from "../../support/gitRepo.ts";
import { useTempRoot } from "../../support/tempRoot.ts";

const IS_WINDOWS = process.platform === "win32";
const temp = useTempRoot("scuttle-include-");

const setup = (files: Readonly<Record<string, string>>) => {
  const repo = makeTempGitRepo(temp.root(), "repo", { files });
  gitSync(repo, "worktree", "add", "-q", "-b", "side", temp.path("tree"));
  const slot: WorktreeSlot = {
    slot: 2,
    port: 20_040,
    portCount: 20,
    path: temp.path("tree"),
    workspaceName: "tree",
    rootPath: repo,
    projectId: ProjectId.make("p"),
  };
  const copy = (withSlot: WorktreeSlot | null = slot) =>
    Effect.runPromise(
      copyIncludedFiles({ root: repo, worktreePath: temp.path("tree"), slot: withSlot }),
    );
  return { repo, copy };
};

describe("copying ignored files into a worktree", () => {
  it("copies and rewrites env files by default, and nothing else", async () => {
    const { copy } = setup({
      ".gitignore": ".env*\n!.env.example\nsecret.pem\nnode_modules/\n",
      ".env.example": "PORT=3000\n",
      "apps/web/index.ts": "",
    });
    temp.write("repo/.env", "PORT=3000\n");
    temp.write("repo/apps/web/.env.local", "API=http://localhost:3000\n");
    temp.write("repo/secret.pem", "key");
    temp.write("repo/node_modules/pkg/.env", "PORT=1\n");
    temp.write("repo/.env.d/bin/python", "binary");

    const report = await copy();
    expect(report.source).toBe("default");
    expect([...report.copied].sort()).toEqual([".env", "apps/web/.env.local"]);
    expect(temp.read("tree/.env")).toBe("PORT=20040\n");
    expect(temp.read("tree/apps/web/.env.local")).toBe("API=http://localhost:20040\n");
    expect(temp.read("tree/.env.example")).toBe("PORT=3000\n");
    for (const path of ["secret.pem", "node_modules", ".env.d"]) {
      expect(temp.exists(`tree/${path}`)).toBe(false);
    }
  });

  it("copies what .worktreeinclude lists instead", async () => {
    const { copy } = setup({
      ".gitignore": ".env\n*.pem\nconfig/local/\n",
      ".worktreeinclude": "# local files\n*.pem\nconfig/local/*\n!config/local/skip.txt\n",
      "config/base.txt": "",
    });
    temp.write("repo/.env", "PORT=3000\n");
    temp.write("repo/certs/dev.pem", "key");
    temp.write("repo/config/local/app.env", "PORT=3000\n");
    temp.write("repo/config/local/skip.txt", "no");

    const report = await copy();
    expect(report.source).toBe("worktreeinclude");
    expect([...report.copied].sort()).toEqual(["certs/dev.pem", "config/local/app.env"]);
    expect(temp.read("tree/config/local/app.env")).toBe("PORT=20040\n");
    expect(temp.exists("tree/.env")).toBe(false);
  });

  it("refuses files Git would offer to commit", async () => {
    const { repo, copy } = setup({ "README.md": "" });
    temp.write("repo/.env", "TOKEN=x\n");
    NodeFS.writeFileSync(temp.path("repo", ".gitignore"), ".env\n");

    const report = await copy();
    expect(report.copied).toEqual([]);
    expect(report.warnings).toHaveLength(1);
    expect(temp.exists("tree/.env")).toBe(false);
    expect(gitSync(repo, "-C", temp.path("tree"), "status", "--porcelain")).toBe("");
  });

  it("keeps a file the worktree already has", async () => {
    const { copy } = setup({ ".gitignore": ".env\n" });
    temp.write("repo/.env", "PORT=3000\n");
    temp.write("tree/.env", "PORT=9\n");
    expect((await copy()).copied).toEqual([]);
    expect(temp.read("tree/.env")).toBe("PORT=9\n");
  });

  it("copies no env file when no slot is free", async () => {
    const { copy } = setup({ ".gitignore": ".env\n" });
    temp.write("repo/.env", "PORT=3000\n");
    const report = await copy(null);
    expect(report.copied).toEqual([]);
    expect(report.warnings.map(({ file }) => file)).toEqual([".env"]);
    expect(temp.exists("tree/.env")).toBe(false);
  });

  it.skipIf(IS_WINDOWS)("keeps private file modes and writes nothing through a link", async () => {
    const { copy } = setup({ ".gitignore": ".env\nshared\n", "keep/a.txt": "" });
    NodeFS.chmodSync(temp.write("repo/.env", "PORT=3000\n"), 0o600);
    temp.write("repo/shared/.env", "PORT=3000\n");
    NodeFS.mkdirSync(temp.path("outside"));
    NodeFS.symlinkSync(temp.path("outside"), temp.path("tree", "shared"));

    const report = await copy();
    expect(report.copied).toEqual([".env"]);
    expect(NodeFS.statSync(temp.path("tree", ".env")).mode & 0o777).toBe(0o600);
    expect(NodeFS.readdirSync(temp.path("outside"))).toEqual([]);
  });

  it.skipIf(IS_WINDOWS)("copies a linked env file as its own file", async () => {
    const { copy } = setup({ ".gitignore": ".env\n" });
    NodeFS.symlinkSync(temp.write("shared.env", "PORT=3000\n"), temp.path("repo", ".env"));
    await copy();
    expect(NodeFS.lstatSync(temp.path("tree", ".env")).isSymbolicLink()).toBe(false);
    expect(temp.read("tree/.env")).toBe("PORT=20040\n");
    expect(temp.read("shared.env")).toBe("PORT=3000\n");
  });
});
