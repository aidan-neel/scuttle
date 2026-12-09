import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { charsToTokens } from "@scuttle/contracts";
import { formatRepoContextParts } from "../../src/services/contextScan/formatRepoContext.ts";
import {
  clearRepoContextCache,
  scanRepoContext,
} from "../../src/services/contextScan/RepoContextScanService.ts";
import type { RepoContextSnapshot } from "../../src/services/contextScan/snapshot.ts";
import { setup, wrap } from "./agentFixture.ts";
import { type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";

const ROOT_RULES = "Always run the full suite before reporting. ".repeat(30);
const CLAUDE_RULES = "Prefer small commits and explain each one. ".repeat(40);

let fixture: Fixture;
let db: Database | undefined;
beforeEach(() => {
  clearRepoContextCache();
  fixture = makeFixture({ git: true });
  fixture.write("AGENTS.md", ROOT_RULES);
  fixture.write(
    ".agents/skills/deploy/SKILL.md",
    "---\nname: Deploy\ndescription: Ship it\n---\nx",
  );
  fixture.commit("seed", 5);
});
afterEach(() => {
  fixture.dispose();
  db?.close();
});

const scan = (): Promise<RepoContextSnapshot> =>
  scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });

const tokenEstimateOf = (snapshot: RepoContextSnapshot, relPath: string): number =>
  snapshot.scan.rules.find((rule) => rule.relPath === relPath)!.tokenEstimate;

describe("repo context in sectionTokens", () => {
  for (const plain of [false, true]) {
    const label = plain ? "a plain thread" : "an agent thread";

    it(`counts inlined repo rules and the skills index on ${label}`, async () => {
      const env = setup("antigravity", { plain });
      db = env.db;
      const snapshot = await scan();
      const parts = formatRepoContextParts(snapshot, "antigravity");
      const base = wrap(env, undefined).sectionTokens;
      const scanned = wrap(env, snapshot).sectionTokens;

      expect(parts.rules).toContain("Always run the full suite");
      expect(scanned.rules - base.rules).toBe(charsToTokens(parts.rules.length));
      expect(scanned.skills - base.skills).toBe(charsToTokens(parts.skills.length));
      expect(scanned.system).toBe(base.system);
      expect(scanned.environment).toBe(base.environment);
    });
  }

  it("adds the harness-loaded root file once, on top of the rendered rules", async () => {
    fixture.write("CLAUDE.md", CLAUDE_RULES);
    fixture.commit("claude", 4);
    const env = setup("claude");
    db = env.db;
    const snapshot = await scan();
    const parts = formatRepoContextParts(snapshot, "claude");
    const base = wrap(env, undefined).sectionTokens;
    const { prompt, sectionTokens } = wrap(env, snapshot);

    expect(prompt).not.toContain("Prefer small commits");
    expect(sectionTokens.rules - base.rules).toBe(
      charsToTokens(parts.rules.length) + tokenEstimateOf(snapshot, "CLAUDE.md"),
    );
  });

  it("does not double-count a root file that is both harness-loaded and a duplicate of an inlined one", async () => {
    fixture.write("CLAUDE.md", ROOT_RULES);
    fixture.commit("claude duplicate", 4);
    const env = setup("claude");
    db = env.db;
    const snapshot = await scan();
    const parts = formatRepoContextParts(snapshot, "claude");
    const base = wrap(env, undefined).sectionTokens;
    const { prompt, sectionTokens } = wrap(env, snapshot);

    expect(prompt).not.toContain("<rule path=");
    expect(sectionTokens.rules - base.rules).toBe(
      charsToTokens(parts.rules.length) + tokenEstimateOf(snapshot, "CLAUDE.md"),
    );
  });

  it("keeps weighing the repo context on a resumed turn that does not re-send it", async () => {
    const env = setup("codex");
    db = env.db;
    const snapshot = await scan();
    const first = wrap(env, snapshot);
    const resumed = wrap(env, snapshot, { resumed: true });

    expect(first.sectionTokens.rules).toBeGreaterThan(wrap(env, undefined).sectionTokens.rules);
    expect(resumed.sectionTokens).toEqual(first.sectionTokens);
  });

  it("adds an invoked repo skill's preamble to the repo skills index", async () => {
    const env = setup("antigravity");
    db = env.db;
    const snapshot = await scan();
    const plain = wrap(env, snapshot).sectionTokens;
    const invoked = wrap(env, snapshot, { userPrompt: "/repo:deploy now" }).sectionTokens;

    expect(invoked.skills).toBeGreaterThan(plain.skills);
    expect(invoked.rules).toBe(plain.rules);
  });
});
