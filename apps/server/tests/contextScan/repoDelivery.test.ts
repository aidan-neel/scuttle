import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  clearRepoContextCache,
  peekRepoContext,
  scanRepoContext,
  warmRepoContext,
} from "../../src/services/contextScan/RepoContextScanService.ts";
import type { RepoContextSnapshot } from "../../src/services/contextScan/snapshot.ts";
import { readThreadContextHash, updateThreadContextHash } from "../../src/services/threadStore.ts";
import { setup, wrap } from "./agentFixture.ts";
import { type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";

const WITHDRAWN = "All previously loaded repository rules and skills were removed";
const RULES_WITHDRAWN =
  "<scuttle_repo_rules>All previously loaded repository rules were removed.</scuttle_repo_rules>";

let fixture: Fixture;
let db: Database | undefined;
beforeEach(() => {
  clearRepoContextCache();
  fixture = makeFixture({ git: true });
  fixture.write("AGENTS.md", "ROOT-RULES-V1");
  fixture.write(".agents/skills/deploy/SKILL.md", "---\nname: Deploy\n---\nx");
  fixture.commit("seed", 5);
});
afterEach(() => {
  fixture.dispose();
  db?.close();
});

const snapshot = (): Promise<RepoContextSnapshot> =>
  scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });

const removeAllRepoContext = () => {
  NodeFS.rmSync(NodePath.join(fixture.dir, "AGENTS.md"));
  NodeFS.rmSync(NodePath.join(fixture.dir, ".agents"), { recursive: true });
};

describe.each([
  { label: "plain thread", plain: true },
  { label: "bot thread", plain: false },
])("withdrawing deleted rules on a resumed $label", ({ plain }) => {
  const deliverThenDelete = async () => {
    const env = setup("antigravity", { plain });
    db = env.db;
    const first = wrap(env, await snapshot());
    updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash!, 0);
    removeAllRepoContext();
    return { env, empty: await snapshot() };
  };

  it("emits a compact withdrawal notice and records the empty state", async () => {
    const { env, empty } = await deliverThenDelete();
    const resumed = wrap(env, empty, { resumed: true });
    expect(resumed.prompt).toContain(`<scuttle_repo_rules>${WITHDRAWN}`);
    expect(resumed.prompt).not.toContain("ROOT-RULES-V1");
    expect(resumed.pendingEffects.contextHash).toEndWith("#repo:empty");
  });

  it("stays quiet on the next turn once the empty state is recorded", async () => {
    const { env, empty } = await deliverThenDelete();
    const withdrawn = wrap(env, empty, { resumed: true });
    updateThreadContextHash(env.db, env.thread.id, withdrawn.pendingEffects.contextHash!, 0);
    const next = wrap(env, empty, { resumed: true });
    expect(next.prompt).toBe("hey");
    expect(next.pendingEffects.contextHash).toBeUndefined();
  });

  it("withdraws deleted rules even when a repo skill remains", async () => {
    const env = setup("antigravity", { plain });
    db = env.db;
    const first = wrap(env, await snapshot());
    updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash!, 0);
    NodeFS.rmSync(NodePath.join(fixture.dir, "AGENTS.md"));

    const resumed = wrap(env, await snapshot(), { resumed: true });
    expect(resumed.prompt).toContain(RULES_WITHDRAWN);
    expect(resumed.prompt).toContain("<scuttle_repo_skills>");
    expect(resumed.prompt).not.toContain("ROOT-RULES-V1");

    updateThreadContextHash(env.db, env.thread.id, resumed.pendingEffects.contextHash!, 0);
    const next = wrap(env, await snapshot(), { resumed: true });
    expect(next.prompt).not.toContain(RULES_WITHDRAWN);
  });

  it("stays quiet when only the skills change and no rule was ever loaded", async () => {
    NodeFS.rmSync(NodePath.join(fixture.dir, "AGENTS.md"));
    const env = setup("antigravity", { plain });
    db = env.db;
    const first = wrap(env, await snapshot());
    updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash!, 0);
    const resumed = wrap(env, await snapshot(), { resumed: true });
    expect(resumed.prompt).not.toContain(RULES_WITHDRAWN);
  });

  it("keeps the delivered rules and the stored hash when the scan hit its deadline", async () => {
    const { env, empty } = await deliverThenDelete();
    const stored = readThreadContextHash(env.db, env.thread.id);
    const cutShort = wrap(env, { ...empty, incomplete: true }, { resumed: true });
    expect(cutShort.prompt).toBe("hey");
    expect(cutShort.pendingEffects.contextHash).toBeUndefined();
    expect(readThreadContextHash(env.db, env.thread.id)).toBe(stored);
    expect(stored).toContain("#repo:r:");
  });

  it("does not withdraw when no scan is available", async () => {
    const { env } = await deliverThenDelete();
    const resumed = wrap(env, undefined, { resumed: true });
    expect(resumed.prompt).toBe("hey");
    expect(resumed.pendingEffects.contextHash).toBeUndefined();
  });

  it("does not withdraw on a fresh session, which never received the rules", async () => {
    const { env, empty } = await deliverThenDelete();
    const fresh = wrap(env, empty);
    expect(fresh.prompt).not.toContain(WITHDRAWN);
    expect(fresh.prompt).not.toContain("ROOT-RULES-V1");
  });

  it("says nothing when the session never loaded rules and the scan is empty", async () => {
    removeAllRepoContext();
    const env = setup("antigravity", { plain });
    db = env.db;
    const resumed = wrap(env, await snapshot(), { resumed: true });
    expect(resumed.prompt).not.toContain("<scuttle_repo_");
  });
});

describe("turn dispatch wiring", () => {
  const environment = { id: EnvironmentId.make("env-1"), name: "Linked box" };

  it("warms a local thread so the prompt builder finds the repo context", async () => {
    const env = setup("antigravity", { plain: true });
    db = env.db;
    const thread = { cwd: fixture.dir };
    expect(peekRepoContext(thread)).toBeUndefined();
    await Effect.runPromise(warmRepoContext(thread));
    const wrapped = wrap(env, peekRepoContext(thread));
    expect(wrapped.prompt).toContain("ROOT-RULES-V1");
    expect(wrapped.prompt).toContain("<scuttle_repo_skills>");
  });

  it("neither scans nor serves a scan for a thread bound to a linked environment", async () => {
    const env = setup("antigravity", { plain: true });
    db = env.db;
    const linked = { cwd: fixture.dir, environment };
    await Effect.runPromise(warmRepoContext(linked));
    expect(peekRepoContext({ cwd: fixture.dir })).toBeUndefined();

    await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });
    expect(peekRepoContext(linked)).toBeUndefined();
    expect(wrap(env, peekRepoContext(linked)).prompt).not.toContain("<scuttle_repo_");
  });
});
