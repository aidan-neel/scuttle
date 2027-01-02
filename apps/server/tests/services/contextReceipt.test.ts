import { test, expect, spyOn } from "bun:test";
import * as Effect from "effect/Effect";
import { TurnId } from "@scuttle/shared/ids";
import { writeModelInstructions } from "../../src/services/agent/modelInstructionsStore.ts";
import { setup } from "../contextScan/agentFixture.ts";
import { insertRunningTurn } from "../support/turnCostHarness.ts";
import { makeClaudeConfig } from "../support/fakeProvider.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import {
  readThreadById,
  readTurnById,
  updateThreadContextHash,
} from "../../src/services/threadStore.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { launchTurnExecution, type ActiveRun } from "../../src/services/turnRunner.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";

test.each(["interrupted", "compacted", "failed compaction"] as const)(
  "reconciles delivery after %s",
  async (reason) => {
    const { db, thread } = setup("claude");
    using _db = db;
    db.run("UPDATE threads SET provider_session_id='session'");
    const wrap = () =>
      wrapPromptForThread({
        db,
        thread: readThreadById(db, thread.id)!,
        userPrompt: "go",
        apiBaseUrl: "http://test",
      });
    db.run("UPDATE agents SET instructions_md='Initial directions'");
    updateThreadContextHash(db, thread.id, wrap().pendingEffects.contextHash!, 0);
    expect(wrap().prompt).not.toContain("Initial directions");
    if (reason === "interrupted")
      db.run("UPDATE agents SET instructions_md='Changed directions',purpose='new purpose'");
    if (reason === "interrupted")
      writeModelInstructions(
        db,
        "claude",
        { enabled: true, content: "temporary guidance" },
        new Date().toISOString(),
      );
    const staged = wrap();
    if (reason === "interrupted") expect(staged.prompt).toContain("temporary guidance");
    const id = TurnId.make("next");
    insertRunningTurn(db, { id, seq: 2 });
    const activeRuns = new Map<string, ActiveRun>();
    const eventBus = await Effect.runPromise(Effect.provide(EventBus.EventBus, EventBus.layer));
    const run = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      input.emit({ kind: "assistant.delta", text: "working" });
      if (reason === "interrupted") return { interrupted: true };
      input.emit({
        kind: "activity.started",
        key: "compact",
        activityKind: "compaction",
        label: "compact",
        activeLabel: "compacting",
      });
      input.emit({
        kind: "activity.updated",
        key: "compact",
        status: reason === "compacted" ? "completed" : "failed",
      });
      return { finalText: "done" };
    });
    try {
      launchTurnExecution(
        {
          db,
          eventBus,
          activeRuns,
          pendingApprovals: new Map(),
          updateThreadStatus: () => null,
          onProjectActivity: () => {},
          maxTurnMs: 4000,
        },
        readThreadById(db, thread.id)!,
        readTurnById(db, id, thread.modelSelection)!,
        staged.prompt,
        makeClaudeConfig("mock"),
        undefined,
        { pendingEffects: staged.pendingEffects },
      );
      await activeRuns.get(thread.id)!.donePromise;
      expect(run).toHaveBeenCalledTimes(1);
      db.run("UPDATE agents SET instructions_md='Initial directions',purpose=''");
      if (reason === "interrupted")
        writeModelInstructions(db, "claude", { enabled: false }, new Date().toISOString());
      const next = wrap();
      if (reason === "interrupted") {
        expect(next.prompt).toContain("model instructions no longer apply");
        expect(next.prompt).not.toContain("Model Stack");
      }
      if (reason === "failed compaction") expect(next.prompt).not.toContain("Initial directions");
      else expect(next.prompt).toContain("Initial directions");
      if (reason === "compacted") expect(next.prompt).toContain("Model Stack");
    } finally {
      run.mockRestore();
    }
  },
);
