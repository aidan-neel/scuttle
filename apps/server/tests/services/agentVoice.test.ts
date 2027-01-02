import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  type Agent,
  type ModelSelection,
  ProviderKind,
  type Thread,
  type TurnOrigin,
} from "@scuttle/contracts";
import { AgentCheckInId, AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import {
  buildAgentStableContext,
  wrapPromptForThread,
} from "../../src/services/agent/agentContext.ts";
import {
  buildCheckInPrompt,
  buildSetupStartPrompt,
  defaultInstructionsMd,
} from "../../src/services/agent/agentPrompts.ts";
import {
  CAPTAIN_WAKEUP_PROMPT,
  PARTIAL_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
import { insertAgentWithCaptain } from "../../src/services/agent/agentCaptainSync.ts";
import {
  AGENT_VOICE_GUIDELINES,
  THREAD_VOICE_GUIDELINES,
} from "../../src/services/agent/agentVoice.ts";
import { insertThreadRow, updateThreadContextHash } from "../../src/services/threadStore.ts";

const NOW = "2026-11-29T00:00:00.000Z";
const API = "http://127.0.0.1:4310";
/** Raise this only for a rule that no existing one can absorb: every lead session pays for it. */
const LEAD_CONTEXT_TOKEN_BUDGET = 4_000;

const setup = (
  kind: ProviderKind,
  options?: { readonly instructionsMd?: string; readonly plain?: boolean },
) => {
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
    kind: "lead",
    projectId,
    projectName: "demo",
    projectPath: "/tmp/demo",
    name: "Demo",
    purpose: "",
    primaryThreadId: threadId,
    runtime: "local",
    modelSelection,
    modelStack: {},
    instructionsMd: options?.instructionsMd ?? defaultInstructionsMd("Demo", "demo", "/tmp/demo"),
    pinned: false,
    needsAttention: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
  if (options?.plain !== true) insertAgentWithCaptain(db, agent);
  return { db, thread, agent };
};

const delivered = (wrapped: ReturnType<typeof wrapPromptForThread>): string =>
  [wrapped.systemPromptAppend ?? "", wrapped.prompt].join("\n");

const occurrences = (text: string, needle: string): number => text.split(needle).length - 1;

const completeFirstTurn = (db: Database, threadId: string) =>
  db
    .prepare(
      "INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json) VALUES ('turn-1', ?, 1, 'hey', 'Hi.', 'completed', ?, ?, '{}')",
    )
    .run(threadId, NOW, NOW);

describe("agent voice", () => {
  it("asks a lead for outcomes in one short message, whatever its saved instructions", () => {
    for (const options of [undefined, { instructionsMd: "Check every change." }]) {
      const { db, thread } = setup("claude", options);
      const text = delivered(
        wrapPromptForThread({ db, thread, userPrompt: "Fix it", apiBaseUrl: API }),
      );
      db.close();

      expect(occurrences(text, "Share outcomes, not activity.")).toBe(1);
      expect(text).toContain("one or two short sentences of plain English");
      expect(text).toContain("Write more only when asked or when the user has to decide");
      expect(text).toContain("stay quiet until related work finishes");
      expect(text).toContain("urgent or scope-changing");
      expect(text).toContain("Combine results in one message");
      expect(text).toContain("Link each worker once");
      expect(text).toContain("Never hide failures, risks, unverified work or decisions");
      expect(text).toContain("Only call verified work done");
      expect(text).toContain("Keep independent work running");
      expect(text).not.toMatch(/play-by-play: one line|2 or 3 short bubbles|then end your turn\./i);
    }
  });

  it("tells a lead to reply before it works and to keep its sidebar line current", () => {
    const { db, thread } = setup("claude");
    const text = delivered(
      wrapPromptForThread({
        db,
        thread,
        userPrompt: "Fix it",
        apiBaseUrl: API,
        hasScuttleTools: true,
      }),
    );
    db.close();

    expect(text).toContain("call `scuttle_send_to_user` before any other tool");
    expect(text).toContain("start the workers in the same turn");
    expect(text).toContain("Update your sidebar line with `scuttle_captain_status`");
    expect(text).toContain("at most 35 characters");
  });

  it("carries no rule that contradicts the short closing message", () => {
    const { db, thread } = setup("claude");
    const text = delivered(
      wrapPromptForThread({
        db,
        thread,
        userPrompt: "Fix it",
        apiBaseUrl: API,
        hasScuttleTools: true,
      }),
    );
    db.close();

    expect(text).not.toMatch(
      /two to four|2.3 short|texts per turn|announce line|Before you (?:dispatch|start a worker)|Explain the split|airy paragraphs|three or more distinct items|one paragraph/i,
    );
    expect(occurrences(text, "backticks")).toBe(1);
    expect(text).toContain("Use backticks only for a literal command or file path the user needs");
    expect(text).toContain(
      "model names, machines, roles, branches, repos, statuses, features or ordinary nouns",
    );
    expect(text).not.toContain("Cite repo files");
    expect(occurrences(text, "You coordinate; workers do the work.")).toBe(1);
    expect(occurrences(text, "Pass `role` to `scuttle_delegate_task`")).toBe(1);
  });

  it("keeps a lead's own context within its token budget", () => {
    const { db, thread } = setup("claude");
    const { sectionTokens } = wrapPromptForThread({
      db,
      thread,
      userPrompt: "Fix it",
      apiBaseUrl: API,
      hasScuttleTools: true,
    });
    db.close();

    expect(sectionTokens.system + sectionTokens.rules).toBeLessThan(LEAD_CONTEXT_TOKEN_BUDGET);
  });

  it.each(ProviderKind.literals)("reaches %s unchanged and once on a fresh session", (kind) => {
    const { db, thread } = setup(kind);
    const wrapped = wrapPromptForThread({
      db,
      thread,
      userPrompt: "hey",
      apiBaseUrl: API,
      providerKind: kind,
    });
    expect(occurrences(delivered(wrapped), AGENT_VOICE_GUIDELINES)).toBe(1);
    expect(delivered(wrapped)).toContain("so it can proceed.");
    db.close();
  });

  it.each(ProviderKind.literals)(
    "tells %s to use the message tool only when it carries Scuttle's tools",
    (kind) => {
      const { db, thread } = setup(kind);
      const wrap = (hasScuttleTools: boolean) =>
        wrapPromptForThread({
          db,
          thread,
          userPrompt: "hey",
          apiBaseUrl: API,
          providerKind: kind,
          hasScuttleTools,
        });
      const carries = !["devin", "mistral-vibe", "cursor"].includes(kind);

      expect(wrap(true).speaksThroughTools).toBe(carries);
      expect(delivered(wrap(true)).includes("The user never sees your normal text")).toBe(carries);
      expect(wrap(false).speaksThroughTools).toBe(false);
      expect(delivered(wrap(false))).not.toContain("scuttle_send_to_user");
      db.close();
    },
  );

  it.each(ProviderKind.literals)(
    "stays available to %s on a resumed session with an unchanged profile",
    (kind) => {
      const { db, thread } = setup(kind);
      const first = wrapPromptForThread({
        db,
        thread,
        userPrompt: "hey",
        apiBaseUrl: API,
        providerKind: kind,
      });
      updateThreadContextHash(db, thread.id, first.pendingEffects.contextHash!, 0);
      completeFirstTurn(db, thread.id);
      const resumed = wrapPromptForThread({
        db,
        thread: { ...thread, providerSessionId: "session-1" },
        userPrompt: "status?",
        apiBaseUrl: API,
        providerKind: kind,
      });
      expect(resumed.pendingEffects.contextHash).toBeUndefined();
      expect(resumed.prompt).toBe("status?");
      // Antigravity takes the static persona as a system prompt; the rest keep it in history.
      if (kind === "antigravity") {
        expect(resumed.systemPromptAppend).toBe(first.systemPromptAppend!);
        expect(resumed.systemPromptAppend).toContain(AGENT_VOICE_GUIDELINES);
      } else {
        expect(resumed.freshSessionPrompt).toContain(AGENT_VOICE_GUIDELINES);
      }
      db.close();
    },
  );

  describe("captain turn reminder", () => {
    const resume = (kind: ProviderKind, options?: { readonly plain?: boolean }) => {
      const env = setup(kind, options);
      const wrap = (
        thread: Thread,
        turn: { readonly userPrompt: string; readonly origin?: TurnOrigin },
      ) =>
        wrapPromptForThread({
          db: env.db,
          thread,
          apiBaseUrl: API,
          providerKind: kind,
          hasScuttleTools: true,
          ...turn,
        });
      const first = wrap(env.thread, { userPrompt: "hey" });
      updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash ?? "", 0);
      completeFirstTurn(env.db, env.thread.id);
      const resumed = { ...env.thread, providerSessionId: "session-1" };
      return {
        ...env,
        wrap: (userPrompt: string, origin: TurnOrigin) => wrap(resumed, { userPrompt, origin }),
      };
    };

    it("repeats on every user turn of a long session that a captain replies first", () => {
      const { db, wrap } = resume("claude");
      const { prompt } = wrap("status?", "user");
      db.close();

      expect(occurrences(prompt, "<scuttle_captain_reminder>")).toBe(1);
      expect(prompt).toContain("one or two short sentences in plain text");
      expect(prompt).toContain("You coordinate.");
      expect(prompt).toContain("Call `scuttle_send_to_user` first");
      expect(prompt).toContain("`scuttle_captain_status`");
      expect(prompt.endsWith("status?")).toBe(true);
    });

    it.each([CAPTAIN_WAKEUP_PROMPT, PARTIAL_WAKEUP_PROMPT, "[PR Watch Update] o/r#1 (Fix)"])(
      "asks for silence unless there is news on the wake-up %p",
      (wakeup) => {
        const { db, wrap } = resume("claude");
        const { prompt } = wrap(wakeup, "system");
        db.close();

        expect(occurrences(prompt, "<scuttle_captain_reminder>")).toBe(1);
        expect(prompt).toContain("one or two short sentences in plain text");
        expect(prompt).toContain("Call `scuttle_send_to_user` only for");
        expect(prompt).toContain("Otherwise send nothing.");
        expect(prompt).not.toContain("Call `scuttle_send_to_user` first");
      },
    );

    it("stays out of turns that answer another agent or a worker, and out of plain threads", () => {
      const captain = resume("claude");
      const plain = resume("claude", { plain: true });
      const prompts = [
        captain.wrap("Which branch?", "agent").prompt,
        captain.wrap("Which branch?", "bounce").prompt,
        plain.wrap("status?", "user").prompt,
      ];
      captain.db.close();
      plain.db.close();

      for (const prompt of prompts) expect(prompt).not.toContain("<scuttle_captain_reminder>");
    });

    it("leaves the stable system prompt byte-identical from turn to turn", () => {
      const { db, agent, wrap } = resume("antigravity");
      const user = wrap("status?", "user");
      const wakeup = wrap(CAPTAIN_WAKEUP_PROMPT, "system");
      const stable = [1, 2].map(() => buildAgentStableContext({ db, agent, apiBaseUrl: API }));
      db.close();

      expect(user.systemPromptAppend).toContain(AGENT_VOICE_GUIDELINES);
      expect(wakeup.systemPromptAppend).toBe(user.systemPromptAppend!);
      expect(stable[0]).toBe(stable[1]!);
      expect(`${stable[0]}${user.systemPromptAppend}`).not.toContain("scuttle_captain_reminder");
    });
  });

  it.each(ProviderKind.literals)(
    "gives a fresh plain %s thread the thread voice without the Agent's delegation rules",
    (kind) => {
      const { db, thread } = setup(kind, { plain: true });
      const wrapped = wrapPromptForThread({
        db,
        thread,
        userPrompt: "hey",
        apiBaseUrl: API,
        providerKind: kind,
      });
      const text = delivered(wrapped);
      expect(occurrences(text, THREAD_VOICE_GUIDELINES)).toBe(1);
      expect(text).not.toContain(AGENT_VOICE_GUIDELINES);
      expect(text).not.toContain("Dispatch by default.");
      expect(text).not.toContain("scuttle-thread://");
      expect(wrapped.prompt.endsWith("</scuttle_reply_style>\n\nhey")).toBe(true);
      db.close();
    },
  );

  it.each(ProviderKind.literals)(
    "leaves the thread voice out of a resumed plain %s turn and keeps it for a fresh restart",
    (kind) => {
      const { db, thread } = setup(kind, { plain: true });
      completeFirstTurn(db, thread.id);
      const resumed = wrapPromptForThread({
        db,
        thread: { ...thread, providerSessionId: "session-1" },
        userPrompt: "status?",
        apiBaseUrl: API,
        providerKind: kind,
      });
      expect(resumed.prompt).toBe("status?");
      expect(resumed.systemPromptAppend ?? "").not.toContain(THREAD_VOICE_GUIDELINES);
      expect(resumed.freshSessionPrompt).toContain(THREAD_VOICE_GUIDELINES);
      db.close();
    },
  );

  it("keeps the full Agent voice, not the thread subset block, on a bot thread", () => {
    const { db, thread } = setup("claude");
    const text = delivered(wrapPromptForThread({ db, thread, userPrompt: "hey", apiBaseUrl: API }));
    expect(text).toContain(AGENT_VOICE_GUIDELINES);
    expect(text).not.toContain("<scuttle_reply_style>");
    db.close();
  });

  it("gives plain threads the reply style without the Agent's worker rules", () => {
    expect(THREAD_VOICE_GUIDELINES).toContain("Lead with the real state or outcome");
    expect(THREAD_VOICE_GUIDELINES).toContain("nested bullets");
    expect(THREAD_VOICE_GUIDELINES).toContain("`apps/web/src/App.tsx:42`");
    expect(THREAD_VOICE_GUIDELINES).not.toMatch(/worker|subagent|delegat|scuttle_send_image/i);
  });

  it("keeps the lead's formatting, question and link rules without naming a provider", () => {
    expect(AGENT_VOICE_GUIDELINES).toContain("[#123](https://...)");
    expect(AGENT_VOICE_GUIDELINES).toContain("Never use an em dash");
    expect(AGENT_VOICE_GUIDELINES).toContain("Ask with scuttle_ask_user when available.");
    expect(AGENT_VOICE_GUIDELINES).toContain("scuttle-thread://<childThreadId>");
    expect(AGENT_VOICE_GUIDELINES).toContain("scuttle-issue://<issueId>");
    expect(AGENT_VOICE_GUIDELINES).not.toMatch(
      /claude|anthropic|codex|openai|gpt|gemini|antigravity|opencode|copilot/i,
    );
  });

  it("keeps em dashes and bold lead-ins out of every Agent prompt template", () => {
    const { db, agent } = setup("claude");
    const prompts = [
      buildAgentStableContext({ db, agent, apiBaseUrl: API }),
      defaultInstructionsMd("Demo", "demo", "/tmp/demo"),
      buildSetupStartPrompt(agent, "Focus on tests"),
      buildCheckInPrompt({
        id: AgentCheckInId.make("check-1"),
        agentId: agent.id,
        summary: "All quiet.",
        activeDelegations: 0,
        openPrs: 0,
        openIssues: 0,
        createdAt: NOW,
      }),
    ];
    for (const prompt of prompts) {
      expect(prompt).not.toContain("—");
      expect(prompt).not.toContain("bold lead-ins");
    }
    db.close();
  });

  it("makes the first greeting short and forbids repo inspection and tool calls", () => {
    const { db, agent } = setup("claude");
    const prompt = buildSetupStartPrompt(agent);

    expect(prompt).toContain("Only say hello on this turn.");
    expect(prompt).toContain("Don't inspect the repo");
    expect(prompt).toContain("save memories");
    expect(prompt).toContain("one short line with your name");
    expect(prompt).toContain("Hi, I'm Demo.");
    expect(prompt).not.toMatch(/git status|git log|scuttle_memory_save|\/api\/providers/);
    expect(prompt).not.toContain("Additional user guidance");
    expect(buildSetupStartPrompt(agent, "  Focus on tests  ")).toEndWith(
      "\n\nAdditional user guidance: Focus on tests",
    );
    db.close();
  });

  it("lets a first hello through", () => {
    expect(THREAD_VOICE_GUIDELINES).toContain("A first hello is one short line");
    expect(AGENT_VOICE_GUIDELINES).toContain("A first hello is one short line");
  });
});
