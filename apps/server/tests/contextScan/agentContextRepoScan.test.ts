import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Agent, ModelSelection, ProviderKind } from "@scuttle/contracts";
import { AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { defaultInstructionsMd } from "../../src/services/agent/agentPrompts.ts";
import { insertAgent } from "../../src/services/agent/agentStore.ts";
import {
  clearRepoContextCache,
  scanRepoContext,
} from "../../src/services/contextScan/RepoContextScanService.ts";
import type { RepoContextSnapshot } from "../../src/services/contextScan/snapshot.ts";
import { insertThreadRow, updateThreadContextHash } from "../../src/services/threadStore.ts";
import { type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";

const NOW = "2026-12-09T00:00:00.000Z";
const API = "http://127.0.0.1:4310";

const setup = (kind: ProviderKind, options?: { readonly plain?: boolean }) => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  const projectId = ProjectId.make("proj-1");
  const threadId = ThreadId.make("thread-1");
  const modelSelection: ModelSelection = {
    providerId: ProviderId.make(kind),
    providerKind: kind,
    model: "any-model",
  };
  db.prepare(
    "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'demo', '/tmp/demo', 1, 'main', ?, ?)",
  ).run(projectId, NOW, NOW);
  const thread = insertThreadRow(db, {
    id: threadId,
    projectId,
    projectName: "demo",
    title: "Demo",
    runtime: "local",
    branch: "main",
    cwd: "/tmp/demo",
    modelSelection,
    runtimeMode: "auto",
    interactionMode: "default",
    status: { kind: "idle" },
    now: NOW,
  })!;
  const agent: Agent = {
    id: AgentId.make("agent-1"),
    projectId,
    projectName: "demo",
    projectPath: "/tmp/demo",
    name: "Demo",
    purpose: "",
    primaryThreadId: threadId,
    runtime: "local",
    modelSelection,
    modelStack: {},
    instructionsMd: defaultInstructionsMd("Demo", "demo", "/tmp/demo"),
    pinned: false,
    needsAttention: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
  if (options?.plain !== true) insertAgent(db, agent);
  db.prepare(
    "INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json) VALUES ('turn-1', ?, 1, 'hey', 'Hi.', 'completed', ?, ?, '{}')",
  ).run(threadId, NOW, NOW);
  return { db, thread, kind };
};

let fixture: Fixture;
let db: Database | undefined;
beforeEach(() => {
  clearRepoContextCache();
  fixture = makeFixture({ git: true });
  fixture.write("AGENTS.md", "ROOT-RULES-V1");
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

const snapshot = (nowMs = NOW_MS): Promise<RepoContextSnapshot> =>
  scanRepoContext(fixture.dir, { nowMs, force: true });

const wrap = (
  env: ReturnType<typeof setup>,
  repoContextScan: RepoContextSnapshot | undefined,
  options?: { readonly resumed?: boolean; readonly userPrompt?: string },
) =>
  wrapPromptForThread({
    db: env.db,
    thread: options?.resumed ? { ...env.thread, providerSessionId: "session-1" } : env.thread,
    userPrompt: options?.userPrompt ?? "hey",
    apiBaseUrl: API,
    providerKind: env.kind,
    repoContextScan,
  });

describe("repo context on a bot thread", () => {
  it("delivers rules and skills on a fresh session, once", async () => {
    const env = setup("antigravity");
    db = env.db;
    const wrapped = wrap(env, await snapshot());
    expect(wrapped.prompt).toContain("<scuttle_repo_rules>");
    expect(wrapped.prompt).toContain("ROOT-RULES-V1");
    expect(wrapped.prompt).toContain("<scuttle_repo_skills>");
    expect(wrapped.systemPromptAppend ?? "").not.toContain("<scuttle_repo_rules>");
    expect(wrapped.pendingEffects.contextHash).toBeDefined();
  });

  it("skips the claude auto-loaded file but still lists it in the manifest", async () => {
    fixture.write("CLAUDE.md", "CLAUDE-ONLY-BODY");
    fixture.commit("claude", 5);
    const env = setup("claude");
    db = env.db;
    const { prompt } = wrap(env, await snapshot());
    expect(prompt).not.toContain("CLAUDE-ONLY-BODY");
    expect(prompt).toContain("ROOT-RULES-V1");
    expect(prompt).toContain("CLAUDE.md [claude_md] scope=. modified");
    expect(prompt).toContain("[auto-loaded by harness]");
  });

  it("keeps the profile hash while rules are unchanged, even as their age grows", async () => {
    const env = setup("antigravity");
    db = env.db;
    const first = wrap(env, await snapshot());
    updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash!, 0);
    const later = wrap(env, await snapshot(NOW_MS + 30 * 86_400_000), { resumed: true });
    expect(later.pendingEffects.contextHash).toBeUndefined();
    expect(later.prompt).toBe("hey");
  });

  it("resends the context with a new hash when a rule file changes", async () => {
    const env = setup("antigravity");
    db = env.db;
    const first = wrap(env, await snapshot());
    updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash!, 0);
    fixture.write("AGENTS.md", "ROOT-RULES-V2");
    const resumed = wrap(env, await snapshot(), { resumed: true });
    expect(resumed.pendingEffects.contextHash).toBeDefined();
    expect(resumed.pendingEffects.contextHash).not.toBe(first.pendingEffects.contextHash);
    expect(resumed.prompt).toContain("ROOT-RULES-V2");
  });

  it("leaves the profile hash alone when the checkout has no repo context", async () => {
    const env = setup("antigravity");
    db = env.db;
    const bare = makeFixture({ git: false });
    try {
      const empty = await scanRepoContext(bare.dir, { nowMs: NOW_MS, force: true });
      expect(wrap(env, empty).pendingEffects.contextHash).toBe(
        wrap(env, undefined).pendingEffects.contextHash,
      );
    } finally {
      bare.dispose();
    }
  });
});

describe("repo context on a plain thread", () => {
  it("delivers on a fresh session, skips when unchanged, and resends after an edit", async () => {
    const env = setup("antigravity", { plain: true });
    db = env.db;
    const first = wrap(env, await snapshot());
    expect(first.prompt).toContain("ROOT-RULES-V1");
    updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash!, 0);

    const unchanged = wrap(env, await snapshot(), { resumed: true });
    expect(unchanged.prompt).toBe("hey");
    expect(unchanged.freshSessionPrompt).toContain("ROOT-RULES-V1");

    fixture.write("AGENTS.md", "ROOT-RULES-V2");
    const edited = wrap(env, await snapshot(), { resumed: true });
    expect(edited.prompt).toContain("ROOT-RULES-V2");
  });
});

describe("repo skill invocation", () => {
  it("resolves a repo skill without vendored skills and points at its path", async () => {
    const env = setup("claude", { plain: true });
    db = env.db;
    const { prompt } = wrap(env, await snapshot(), { userPrompt: "/deploy to staging" });
    expect(prompt).toContain('source="repo"');
    expect(prompt).toContain(`${fixture.dir}/.agents/skills/deploy/SKILL.md`);
    expect(prompt).not.toContain("Vendored sibling skills");
    expect(prompt.endsWith("to staging")).toBe(true);
  });

  it("leaves an unknown command untouched", async () => {
    const env = setup("claude", { plain: true });
    db = env.db;
    const { prompt } = wrap(env, await snapshot(), { userPrompt: "/nope now" });
    expect(prompt.endsWith("/nope now")).toBe(true);
    expect(prompt).not.toContain("<scuttle_skill");
  });
});
