import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { type Agent, type ModelSelection, ProviderKind } from "@scuttle/contracts";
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
import { insertAgent } from "../../src/services/agent/agentStore.ts";
import {
  AGENT_VOICE_GUIDELINES,
  omitRetiredVoiceSection,
  THREAD_VOICE_GUIDELINES,
} from "../../src/services/agent/agentVoice.ts";
import { insertThreadRow, updateThreadContextHash } from "../../src/services/threadStore.ts";

const NOW = "2026-11-29T00:00:00.000Z";
const API = "http://127.0.0.1:4310";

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
  if (options?.plain !== true) insertAgent(db, agent);
  return { db, thread, agent };
};

const RETIRED_VOICE_SECTION = `${[
  "## Voice & Messaging",
  "Write like a sharp teammate sending a tight status update or reply, never an essay or assistant boilerplate.",
  "Lead with the real state or answer in the first sentence. Skip greetings, cheerleading, throat-clearing, repeating the user's request, and sign-offs ('Let me know if you need anything else!').",
  "Keep sentences short, plain, and direct. Use contractions naturally ('I'd', 'It'll', 'didn't').",
  "Weave concrete identifiers (short commit SHAs, branch names, PR/issue keys, file paths) inline in prose instead of dumping markdown tables or layers of headings.",
  "Use compact bold lead-ins (e.g. 'Waiting on you:', 'Blocked:', 'Backlog:') and tight numbered items only when there are distinct decisions or items; for simple replies, 1-3 plain sentences is enough.",
  "When a decision is needed, give your concrete call ('I'd go with X. Say the word and I'll start.') and explicitly note anything you left untouched.",
  "No emojis, no filler, no fluff.",
].join("\n- ")}\n`;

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
  it("limits chat for new leads and leads with saved instructions", () => {
    const { db, thread } = setup("claude", { instructionsMd: "Check every change." });
    const wrapped = wrapPromptForThread({ db, thread, userPrompt: "Fix it", apiBaseUrl: API });
    db.close();

    for (const text of [defaultInstructionsMd("Demo", "demo", "/tmp/demo"), delivered(wrapped)]) {
      expect(text).toContain("2–3 short conversational texts per turn");
      expect(text).toContain("Never narrate play-by-play edits");
      expect(text).not.toContain("activity trace");
    }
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

  it("draws every thread voice rule from the Agent voice and asks for cited repo paths", () => {
    const rules = THREAD_VOICE_GUIDELINES.split("\n");
    expect(rules.length).toBeGreaterThan(4);
    expect(rules.every((rule) => AGENT_VOICE_GUIDELINES.includes(rule))).toBe(true);
    expect(THREAD_VOICE_GUIDELINES).toContain("Lead with the real state or outcome");
    expect(THREAD_VOICE_GUIDELINES).toContain("nested bullets");
    expect(THREAD_VOICE_GUIDELINES).toContain("`apps/web/src/App.tsx:42`");
    expect(THREAD_VOICE_GUIDELINES).not.toMatch(/worker|subagent|delegat|scuttle_send_image/i);
  });

  it("models a completed update in short paragraphs without naming a provider", () => {
    expect(AGENT_VOICE_GUIDELINES).toContain("a blank line between paragraphs");
    expect(AGENT_VOICE_GUIDELINES).toContain(
      "Don't use Markdown headings, nested bullets, or tables",
    );
    expect(AGENT_VOICE_GUIDELINES).toContain("Never use an em dash");
    expect(AGENT_VOICE_GUIDELINES).toContain(
      "Fixed the tab widths across all three views.\n\nThe layout tests passed",
    );
    expect(AGENT_VOICE_GUIDELINES).toContain("Delegate every concrete task to workers");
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
    expect(prompt).toContain("one or two short, warm, conversational sentences");
    expect(prompt).toContain("I'm Demo, ready for any work");
    expect(prompt).not.toMatch(/git status|git log|scuttle_memory_save|\/api\/providers/);
    expect(prompt).not.toContain("Additional user guidance");
    expect(buildSetupStartPrompt(agent, "  Focus on tests  ")).toEndWith(
      "\n\nAdditional user guidance: Focus on tests",
    );
    db.close();
  });

  it("lets a first hello through and keeps casual chat to a couple of sentences", () => {
    expect(THREAD_VOICE_GUIDELINES).toContain("A first hello is one short line");
    expect(THREAD_VOICE_GUIDELINES).not.toContain("Skip preambles, greetings");
    expect(AGENT_VOICE_GUIDELINES).toContain(
      "Casual chat gets one or two conversational sentences",
    );
    expect(defaultInstructionsMd("Demo", "demo", "/tmp/demo")).toContain(
      "Keep casual chat to one or two conversational sentences.",
    );
  });

  it("drops an unedited voice section stored by an earlier release and keeps an edited one", () => {
    const stored = `# Demo\n\nIntro.\n\n${RETIRED_VOICE_SECTION}\n## Responsibilities\n1. Work.`;
    expect(omitRetiredVoiceSection(stored)).toBe(
      "# Demo\n\nIntro.\n\n## Responsibilities\n1. Work.",
    );

    const edited = stored.replace("\n\n## Resp", "\n- Answer in Spanish.\n\n## Resp");
    expect(edited).not.toBe(stored);
    expect(omitRetiredVoiceSection(edited)).toBe(edited);

    const { db, agent } = setup("claude", { instructionsMd: stored });
    const context = buildAgentStableContext({ db, agent, apiBaseUrl: API });
    expect(context).not.toContain("## Voice & Messaging");
    expect(context).toContain("## Responsibilities\n1. Work.");
    db.close();
  });
});
