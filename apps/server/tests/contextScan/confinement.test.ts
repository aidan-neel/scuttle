import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  MAX_CONTEXT_FILE_BYTES,
  readBoundedText,
} from "../../src/services/contextScan/boundedRead.ts";
import { formatRepoContext } from "../../src/services/contextScan/formatRepoContext.ts";
import {
  clearRepoContextCache,
  scanRepoContext,
} from "../../src/services/contextScan/RepoContextScanService.ts";
import {
  discoverRepoContext,
  MAX_SCAN_DIRS,
} from "../../src/services/contextScan/scanDiscovery.ts";
import { type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";
import { removeDir } from "../support/removeDir.ts";
import { CAN_LINK_FILES, linkDir } from "../support/platform.ts";

let fixture: Fixture;
let outside: string;
beforeEach(() => {
  clearRepoContextCache();
  outside = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ctxout-")));
});
afterEach(() => {
  fixture.dispose();
  removeDir(outside);
});

const linkPath = (relPath: string) => {
  const abs = NodePath.join(fixture.dir, relPath);
  NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
  return abs;
};
const linkFile = (target: string, relPath: string) => NodeFS.symlinkSync(target, linkPath(relPath));
const itLinksFiles = it.skipIf(!CAN_LINK_FILES);

describe("symlink confinement", () => {
  it("rejects a rule directory that is a symlink to a directory outside the checkout", async () => {
    fixture = makeFixture({ git: false });
    NodeFS.writeFileSync(NodePath.join(outside, "secret.md"), "outside rule");
    linkDir(outside, linkPath(".claude/rules"));
    expect((await discoverRepoContext(fixture.dir)).rules).toEqual([]);
  });

  it("rejects a parent of a rule directory that is a symlink outside the checkout", async () => {
    fixture = makeFixture({ git: false });
    NodeFS.mkdirSync(NodePath.join(outside, "rules"));
    NodeFS.writeFileSync(NodePath.join(outside, "rules/secret.md"), "outside rule");
    linkDir(outside, linkPath(".cursor"));
    expect((await discoverRepoContext(fixture.dir)).rules).toEqual([]);
  });

  it("rejects a skill directory that is a symlink outside the checkout", async () => {
    fixture = makeFixture({ git: false });
    NodeFS.mkdirSync(NodePath.join(outside, "deploy"));
    NodeFS.writeFileSync(NodePath.join(outside, "deploy/SKILL.md"), "outside skill");
    linkDir(outside, linkPath(".agents/skills"));
    expect((await discoverRepoContext(fixture.dir)).skills).toEqual([]);
  });

  itLinksFiles("rejects a root instruction file that links outside the checkout", async () => {
    fixture = makeFixture({ git: false });
    NodeFS.writeFileSync(NodePath.join(outside, "AGENTS.md"), "outside instructions");
    linkFile(NodePath.join(outside, "AGENTS.md"), "AGENTS.md");
    expect((await discoverRepoContext(fixture.dir)).rules).toEqual([]);
  });

  it("follows an in-checkout rule directory link and still reads inside the checkout", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("shared/rules/team.md", "team rule");
    linkDir("../shared/rules", linkPath(".claude/rules"));
    const { rules } = await discoverRepoContext(fixture.dir);
    expect(rules.map((rule) => rule.relPath)).toEqual([".claude/rules/team.md"]);
    expect(rules[0]?.realPath).toBe(NodePath.join(fixture.dir, "shared/rules/team.md"));
  });
});

describe("bounded fd reads", () => {
  it("returns the text of a regular file", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("a.md", "hello");
    expect(await readBoundedText(NodePath.join(fixture.dir, "a.md"), fixture.dir)).toBe("hello");
  });

  itLinksFiles("refuses a symlink at the final path component", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("a.md", "hello");
    linkFile("a.md", "b.md");
    expect(await readBoundedText(NodePath.join(fixture.dir, "b.md"), fixture.dir)).toBeNull();
  });

  it("refuses a file larger than the byte limit and a directory", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("big.md", "x".repeat(MAX_CONTEXT_FILE_BYTES + 1));
    expect(await readBoundedText(NodePath.join(fixture.dir, "big.md"), fixture.dir)).toBeNull();
    expect(await readBoundedText(fixture.dir, fixture.dir)).toBeNull();
  });
});

describe("bounded reads re-verify confinement at open", () => {
  it("rejects a file reached through a parent directory swapped for an outside symlink", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("rules/a.md", "inside");
    const discovered = NodePath.join(fixture.dir, "rules/a.md");
    expect(await readBoundedText(discovered, fixture.dir)).toBe("inside");

    NodeFS.writeFileSync(NodePath.join(outside, "a.md"), "outside secret");
    NodeFS.rmSync(NodePath.join(fixture.dir, "rules"), { recursive: true });
    linkDir(outside, linkPath("rules"));
    expect(await readBoundedText(discovered, fixture.dir)).toBeNull();
  });

  it("rejects a real path outside the canonical root", async () => {
    fixture = makeFixture({ git: false });
    const secret = NodePath.join(outside, "secret.md");
    NodeFS.writeFileSync(secret, "outside secret");
    expect(await readBoundedText(secret, fixture.dir)).toBeNull();
  });
});

describe.skipIf(!CAN_LINK_FILES)("in-checkout root instruction links", () => {
  const seedLinked = () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", "SHARED-RULES-BODY");
    linkFile("AGENTS.md", "CLAUDE.md");
    fixture.commit("link", 5);
  };

  it("discovers CLAUDE.md -> AGENTS.md as its own rule that resolves inside the checkout", async () => {
    seedLinked();
    const { rules } = await discoverRepoContext(fixture.dir);
    expect(rules.map((rule) => [rule.relPath, rule.kind])).toEqual([
      ["AGENTS.md", "agents_md"],
      ["CLAUDE.md", "claude_md"],
    ]);
    expect(rules[1]?.realPath).toBe(NodePath.join(fixture.dir, "AGENTS.md"));
  });

  it("inlines the shared body once for a harness that loads neither file", async () => {
    seedLinked();
    const snapshot = await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });
    const [rules] = formatRepoContext(snapshot, "antigravity");
    expect(rules!.split("SHARED-RULES-BODY").length - 1).toBe(1);
  });

  it("inlines nothing twice for claude, which loads CLAUDE.md itself", async () => {
    seedLinked();
    const snapshot = await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });
    const [rules] = formatRepoContext(snapshot, "claude");
    expect(rules).not.toContain("SHARED-RULES-BODY");
  });
});

describe("shared directory cap", () => {
  it("counts rule directory walks toward the same cap as the checkout walk", async () => {
    fixture = makeFixture({ git: false });
    for (let i = 0; i < MAX_SCAN_DIRS + 50; i += 1) {
      NodeFS.mkdirSync(
        NodePath.join(fixture.dir, ".cursor/rules", `d${String(i).padStart(5, "0")}`),
        {
          recursive: true,
        },
      );
    }
    fixture.write(".cursor/rules/zz-last/late.md", "never reached");
    const { rules } = await discoverRepoContext(fixture.dir);
    expect(rules).toEqual([]);
  });
});

describe("force refresh", () => {
  it("re-reads an edit that keeps both the size and the mtime", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("AGENTS.md", "ROOT-RULES-V1");
    const file = NodePath.join(fixture.dir, "AGENTS.md");
    const stamp = new Date(NOW_MS - 86_400_000);
    NodeFS.utimesSync(file, stamp, stamp);
    const first = await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });

    fixture.write("AGENTS.md", "ROOT-RULES-V2");
    NodeFS.utimesSync(file, stamp, stamp);
    const stale = await scanRepoContext(fixture.dir, { nowMs: NOW_MS + 60_000 });
    expect(stale.scan.rules[0]?.sha256).toBe(first.scan.rules[0]?.sha256);

    const forced = await scanRepoContext(fixture.dir, { nowMs: NOW_MS + 60_000, force: true });
    expect(forced.scan.rules[0]?.sha256).not.toBe(first.scan.rules[0]?.sha256);
    expect(forced.bodies.get("AGENTS.md")?.text).toBe("ROOT-RULES-V2");
  });
});
