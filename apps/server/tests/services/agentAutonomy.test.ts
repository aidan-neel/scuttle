import { describe, expect, it } from "bun:test";
import { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import {
  AGENT_AUTONOMY_GUIDELINES,
  PLAN_MODE_TURN_NOTICE,
  THREAD_AUTONOMY_CONTEXT,
} from "../../src/services/agent/agentAutonomy.ts";
import {
  DELEGATION_WAKEUP_PROMPT,
  makeDelegationWakeup,
  PARTIAL_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
import { insertDelegation } from "../../src/services/agent/agentWorkStore.ts";
import {
  awaitFinalWakeup,
  listOwedWakeups,
  oweWakeup,
} from "../../src/services/agent/owedWakeupStore.ts";
import {
  insertThreadRow,
  readTurnsForThread,
  updateThreadContextHash,
} from "../../src/services/threadStore.ts";
import { setup, wrap } from "../contextScan/agentFixture.ts";

const setupThread = (role: "plain" | "lead" | "worker") => {
  const env = setup("antigravity", { plain: role !== "lead" });
  if (role === "worker") {
    const { db, thread } = env;
    const parent = ThreadId.make("parent");
    insertThreadRow(db, { ...thread, id: parent, now: thread.createdAt });
    insertDelegation(db, {
      id: AgentDelegationId.make("assignment"),
      parentThreadId: parent,
      childThreadId: thread.id,
      role: "medium",
      kind: "task",
      title: "Fix tabs",
      brief: "Fix the tab widths",
      modelSelection: thread.modelSelection,
      status: "running",
      starting: false,
      bounceCount: 0,
      maxBounces: 2,
      createdAt: thread.createdAt,
    });
  }
  return env;
};

describe("autonomous execution", () => {
  it("supersedes saved instructions after the profile without reviving old reply examples", () => {
    const env = setupThread("lead");
    const saved = "Converse First. Then end your turn.";
    env.db.run("UPDATE agents SET instructions_md = ?", [saved]);
    const stable = wrap(env, undefined).systemPromptAppend!;
    expect(stable).toContain(
      `Instructions (instructionsMd):\n${saved}\n\n${AGENT_AUTONOMY_GUIDELINES}`,
    );
    expect(stable).toContain("complete every requested item, PR, and verification step");
    expect(stable).toContain("Honor the user's limits and explicit stop points");
    expect(stable).not.toContain("main");
    expect(stable).not.toContain("Say the word and I'll start.");
    expect(stable).not.toContain("What should we start on?");
    env.db.close();
  });

  it("puts autonomy before plain thread style on a fresh session and leaves resumes alone", () => {
    const env = setupThread("plain");
    const fresh = wrap(env, undefined);
    expect(fresh.prompt).toStartWith("<scuttle_interaction_mode>");
    expect(fresh.prompt).toContain("</scuttle_interaction_mode>\n\n<scuttle_reply_style>");
    expect(fresh.prompt).toEndWith("</scuttle_reply_style>\n\nhey");
    expect(fresh.prompt).not.toMatch(/worker|delegat/i);
    const next = wrap(env, undefined, { resumed: true, userPrompt: "Continue" });
    expect(next.prompt).toBe("Continue");
    expect(next.freshSessionPrompt).toContain(THREAD_AUTONOMY_CONTEXT);
    expect(next.sectionTokens.system).toBe(fresh.sectionTokens.system);
    env.db.close();
  });

  it.each(["plain", "lead", "worker"] as const)(
    "limits Plan mode to the current %s turn",
    (role) => {
      const env = setupThread(role);
      const planning = { ...env, thread: { ...env.thread, interactionMode: "plan" as const } };
      const first = wrap(planning, undefined);
      if (first.pendingEffects.contextHash) {
        updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash, 0);
      }
      const resume = { resumed: true, userPrompt: "Continue" };
      const next = wrap(planning, undefined, resume);
      const normal = wrap(env, undefined, resume);
      for (const text of [first.prompt, next.prompt, next.freshSessionPrompt!]) {
        expect(text).toContain(PLAN_MODE_TURN_NOTICE);
      }
      expect(next.prompt).toBe(`${PLAN_MODE_TURN_NOTICE}\n\nContinue`);
      expect(normal.prompt).toBe("Continue");
      expect(normal.freshSessionPrompt).not.toContain("<scuttle_plan_mode>");
      expect(first.systemPromptAppend ?? "").not.toContain("<scuttle_plan_mode>");
      expect(first.systemPromptAppend ?? "").not.toContain("main");
      expect(next.systemPromptAppend).toEqual(first.systemPromptAppend);
      expect(normal.systemPromptAppend).toEqual(first.systemPromptAppend);
      if (role === "worker") {
        expect(first.systemPromptAppend).toContain("strictly within your brief");
        expect(first.prompt).toContain(THREAD_AUTONOMY_CONTEXT);
      }
      env.db.close();
    },
  );

  it("continues open work after handoff unless planning", () => {
    const env = setupThread("lead");
    const thread = { ...env.thread, activeSummary: "PR 1 is complete." };
    const { prompt } = wrap({ ...env, thread }, undefined);
    expect(prompt).toContain(
      "<scuttle_session_handoff>\nPR 1 is complete.\nUnless in Plan mode, continue open work",
    );
    expect(prompt).toContain("without asking again");
    env.db.close();
  });

  it("keeps dispatch, follow-up and steer guidance consistent", () => {
    for (const name of ["scuttle_delegate_task", "scuttle_task_message", "scuttle_task_steer"]) {
      const tool = SCUTTLE_MCP_TOOLS.find((t) => t.name === name)!;
      expect(tool.description).toContain("Continue any independent work");
      expect(tool.description).toContain("end your turn only when nothing else can proceed");
      expect(tool.description).not.toContain("Then end your turn");
    }
  });
});

const LEGACY_REVIEW_LINE =
  "Review them now. Call scuttle_thread_read with compact: true only when a summary leaves out something you need.";

const LEGACY_DELEGATION_WAKEUP_PROMPT = [
  "Scuttle woke you: every worker you delegated has settled. The results you have not seen yet are in the Scuttle delta for this turn.",
  LEGACY_REVIEW_LINE,
  "A worker marked canceled did not finish. If server restarts kept interrupting it, resume it with scuttle_task_message when its work is still needed. Otherwise it was stopped on purpose, so leave its work.",
  "A worker marked needs_review said it was done, but Scuttle could not verify the work; its summary starts with why. Check that work before you rely on it.",
  "If the work needs fixes, a follow-up, or verification, start a fresh worker with the right role and end your turn; Scuttle wakes you again when it settles. Use scuttle_task_message only when the old worker holds uncommitted worktree state or a live process.",
  "Otherwise give the user a concise final update.",
].join("\n");

const LEGACY_PARTIAL_WAKEUP_PROMPT = [
  "Scuttle woke you: a worker you delegated has settled while others still run. The new results are in the Scuttle delta for this turn.",
  LEGACY_REVIEW_LINE,
  "Act only on what these results let you do now: start the worker they unblock, message or cancel a running one, or share a finding with scuttle_findings. Then end your turn. Scuttle wakes you again as the others settle, so never wait for them or repeat their work.",
  "If nothing can move yet, end your turn with one short line. Keep the final update for when the last worker settles.",
].join("\n");

const PREVIOUS_DELEGATION_WAKEUP_PROMPT = [
  "Scuttle woke you: every worker you delegated has settled. Review the new results in the Scuttle delta against the user's full request. Call scuttle_thread_read with compact: true only if a summary lacks needed detail.",
  "Verify work marked needs_review before relying on it. Leave canceled work alone unless repeated server restarts interrupted it and it is still needed. In that case, resume it with scuttle_task_message.",
  "Check for fixes, follow-ups, verification, and other requested items or PRs still left. Continue right away without asking again. Start a fresh worker, sized to the task, for each item left. Reuse a settled worker only for uncommitted worktree state or a live process.",
  "Give the user a concise final update only when the entire request is complete or genuinely blocked on a user decision or irreversible action.",
].join("\n");

const INLINE_DEFAULT_WAKEUP_PROMPT = PREVIOUS_DELEGATION_WAKEUP_PROMPT.replace(
  "Start a fresh worker, sized to the task, for each item left.",
  "Work inline or, if the workflow calls for it, start a fresh worker.",
);

describe("delegation wakeups", () => {
  it("continues the full request after a worker settles", () => {
    expect(DELEGATION_WAKEUP_PROMPT).toContain("user's full request");
    expect(DELEGATION_WAKEUP_PROMPT).toContain("Verify needs_review");
    expect(DELEGATION_WAKEUP_PROMPT).toContain("continue right away without asking again");
    expect(DELEGATION_WAKEUP_PROMPT).toContain(
      "Do what is small yourself. Start a fresh worker only",
    );
    expect(DELEGATION_WAKEUP_PROMPT).toContain(
      "only when the entire request is complete or genuinely blocked",
    );
    expect(PARTIAL_WAKEUP_PROMPT).toContain(
      "continue any independent work from the user's request",
    );
    expect(PARTIAL_WAKEUP_PROMPT).toContain("only when progress depends on running workers");
  });

  it("honors stopped wakeups and detects final updates owed across upgrades", () => {
    const { db, thread } = setupThread("plain");
    const wakeup = makeDelegationWakeup({
      db,
      sendAgentTurn: () => Effect.die("Unexpected agent turn"),
      sendThreadTurn: () => Effect.die("Unexpected thread turn"),
      onNoWakeup: () => undefined,
    });
    const turn = readTurnsForThread(db, thread)[0]!;
    for (const userMessage of [
      DELEGATION_WAKEUP_PROMPT,
      PARTIAL_WAKEUP_PROMPT,
      DELEGATION_WAKEUP_PROMPT.replace(
        "Do what is small yourself. Start a fresh worker only for a larger independent task.",
        "Start a fresh worker only for outstanding tasks or specific gaps.",
      ),
      PREVIOUS_DELEGATION_WAKEUP_PROMPT,
      INLINE_DEFAULT_WAKEUP_PROMPT,
      LEGACY_DELEGATION_WAKEUP_PROMPT,
      LEGACY_PARTIAL_WAKEUP_PROMPT,
    ]) {
      oweWakeup(db, thread.id);
      wakeup.parentTurnSettled({ ...turn, origin: "system", status: "interrupted", userMessage });
      expect(listOwedWakeups(db)).toEqual([]);
    }
    awaitFinalWakeup(db, thread.id);
    for (const message of [PARTIAL_WAKEUP_PROMPT, LEGACY_PARTIAL_WAKEUP_PROMPT]) {
      db.run("UPDATE turns SET user_message = ?", [message]);
      expect(wakeup.awaitsWorkers(thread.id)).toBe(true);
    }
    wakeup.dispose();
    db.close();
  });
});
