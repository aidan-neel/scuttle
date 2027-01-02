import { expect, test, describe } from "bun:test";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { AgentMemoryId, AgentId, ProviderId } from "@scuttle/shared/ids";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { insertMemory } from "../../src/services/agent/agentMemoryStore.ts";
import {
  persistTurnContextEffects,
  commitAcceptedPromptEffects,
} from "../../src/services/agent/turnContextEffects.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import { writePreset } from "../../src/services/modelStack/presetStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { writeModelInstructions } from "../../src/services/agent/modelInstructionsStore.ts";
import { scanRepoContext } from "../../src/services/contextScan/RepoContextScanService.ts";
import { setup } from "../contextScan/agentFixture.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const now = "2026-12-07T00:00:00.000Z";
const selection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "new-seat",
};
describe("session context sections", () => {
  const temp = useTempDirs();
  function fixture(kind: "antigravity" | "claude" | "codex" | "muse") {
    const { db, thread } = setup(kind);
    db.run("UPDATE threads SET provider_session_id='session'");
    const dataDir = temp.make("scuttle-delivery-");
    const wrap = (repoContextScan?: Awaited<ReturnType<typeof scanRepoContext>>) =>
      wrapPromptForThread({
        db,
        dataDir,
        thread: readThreadById(db, thread.id)!,
        userPrompt: "next",
        apiBaseUrl: "http://scuttle.test",
        hasScuttleTools: true,
        repoContextScan,
      });
    const commit = ({ pendingEffects: effects }: ReturnType<typeof wrap>) => {
      commitAcceptedPromptEffects(db, effects);
      persistTurnContextEffects({
        db,
        threadId: thread.id,
        sessionEpoch: 0,
        completedAt: now,
        effects,
      });
    };
    return { db, wrap, commit, dataDir, thread };
  }
  test("the system append survives independent stack, override, policy and identity edits", () => {
    const { db, wrap, commit } = fixture("antigravity");
    using _database = db;
    const first = wrap();
    expect(first.systemPromptAppend).toContain("You coordinate");
    expect(first.systemPromptAppend).not.toContain("Demo");
    commit(first);
    const changed = (expected: string) => {
      const turn = wrap();
      expect(turn.systemPromptAppend).toBe(first.systemPromptAppend!);
      expect(turn.prompt).toContain(expected);
      expect(turn.prompt).not.toContain("<scuttle_checkout>");
      expect(turn.freshSessionPrompt).toContain("<scuttle_checkout>");
      expect(wrap().prompt).toBe(turn.prompt);
      commit(turn);
      expect(wrap().prompt).not.toContain(expected);
      return turn;
    };
    writeModelStackEnabled(db, true);
    writeModelTierScope(db, { kind: "global" }, { nano: selection });
    changed("new-seat");
    db.run("UPDATE agents SET model_stack_json=?", [
      JSON.stringify({ review: { ...selection, model: "new-reviewer" } }),
    ]);
    expect(changed("new-reviewer").prompt).not.toContain("new-seat");
    writePreset(db, "fast-cheap", { nano: selection });
    expect(changed("Escalation:").prompt).not.toContain("new-reviewer");
    db.run("UPDATE agents SET name='Fresh name', purpose='Fresh purpose'");
    expect(changed("Fresh name").prompt).toContain("Fresh purpose");
    db.run("UPDATE agents SET instructions_md='Custom directions'");
    const update = changed("Custom directions");
    expect(update.prompt).not.toContain("Fresh name");
    for (const text of [
      "new-seat",
      "new-reviewer",
      "Fresh name",
      "Custom directions",
      "Escalation:",
    ])
      expect(update.freshSessionPrompt).toContain(text);
  });
  test.each(["antigravity", "claude", "muse", "codex"] as const)(
    "diffs and withdraws individual Drive documents for %s",
    (kind) => {
      const { db, wrap, commit, dataDir, thread } = fixture(kind);
      using _database = db;
      const folder = join(dataDir, "drive", "captains", thread.id);
      mkdirSync(folder, { recursive: true });
      const path = join(folder, "CREW.md");
      writeFileSync(path, "First crew rules");
      writeFileSync(join(folder, "NOTES.md"), "Private notes");
      const first = wrap();
      expect(first.prompt).toContain("First crew rules");
      expect(first.prompt).toContain("Private notes");
      commit(first);
      expect(wrap().prompt).not.toContain("Scuttle Drive");
      expect(wrap().freshSessionPrompt).toContain("Private notes");
      writeFileSync(path, "Revised crew rules");
      const edited = wrap();
      expect(edited.prompt).toContain("Revised crew rules");
      expect(edited.prompt).not.toContain("Private notes");
      expect(edited.prompt).not.toContain("Model Stack");
      commit(edited);
      writeFileSync(path, "");
      const empty = wrap();
      expect(empty.prompt).toContain("CREW.md no longer apply");
      commit(empty);
      expect(wrap().prompt).not.toContain("CREW.md");
      writeFileSync(path, "Restored");
      commit(wrap());
      unlinkSync(path);
      const removed = wrap();
      expect(removed.prompt).toContain("CREW.md no longer apply");
      expect(removed.freshSessionPrompt).not.toContain("CREW.md");
      expect(removed.freshSessionPrompt).toContain("Private notes");
      commit(removed);
      expect(wrap().prompt).not.toContain("CREW.md");
      db.run("UPDATE threads SET provider_session_id='replacement',last_context_hash='pending'");
      const retry = wrap();
      expect(retry.prompt).toContain("Private notes");
      expect(retry.prompt).toContain("Model Stack");
      commit(retry);
      expect(wrap().prompt).not.toContain("Private notes");
    },
  );
  test("equal timestamps sort pinned memories by id and changes leave repo and stack untouched", async () => {
    const { db, wrap, commit } = fixture("antigravity");
    using _database = db;
    const { repo } = temp.gitRepo("scuttle-kv-", { "AGENTS.md": "Shared repo guidelines" });
    const snapshot = await scanRepoContext(repo, { nowMs: Date.now(), force: true });
    writeModelInstructions(
      db,
      "antigravity",
      { enabled: true, content: "Stack instructions" },
      now,
    );
    for (const id of ["z", "a"])
      insertMemory(db, {
        id: AgentMemoryId.make(id),
        agentId: AgentId.make("agent-1"),
        title: "Decision " + id,
        category: "decision",
        content: "Memory " + id,
        pinned: true,
        source: "user",
        createdAt: now,
        updatedAt: now,
      });
    const first = wrap(snapshot);
    expect(first.prompt.indexOf("Memory a")).toBeLessThan(first.prompt.indexOf("Memory z"));
    expect(first.prompt).toContain("Memory a");
    commit(first);
    db.run("UPDATE agent_memories SET content='Updated decision' WHERE id='z'");
    const edited = wrap(snapshot);
    expect(edited.prompt).toContain("Updated decision");
    for (const text of ["Shared repo guidelines", "Stack instructions", "<scuttle_checkout>"]) {
      expect(edited.prompt).not.toContain(text);
      expect(edited.freshSessionPrompt).toContain(text);
    }
    commit(edited);
    db.run("UPDATE agent_memories SET pinned=0");
    const removed = wrap(snapshot);
    expect(removed.prompt).toContain("pinned memories no longer apply");
    commit(removed);
    expect(wrap(snapshot).prompt).not.toContain("pinned memories");
  });
});
