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
} from "../../src/services/agent/agentVoice.ts";
import { insertThreadRow, updateThreadContextHash } from "../../src/services/threadStore.ts";
import { DEFAULT_CREW_LIMITS } from "../../src/serverLimits.ts";

const NOW = "2026-11-29T00:00:00.000Z";
const API = "http://127.0.0.1:4310";

const setup = (kind: ProviderKind, options?: { readonly instructionsMd?: string }) => {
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
  insertAgent(db, agent);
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

describe("agent voice", () => {
  it.each(ProviderKind.literals)("reaches %s unchanged and once on a fresh session", (kind) => {
    const { db, thread } = setup(kind);
    const wrapped = wrapPromptForThread({
      db,
      thread,
      userPrompt: "hey",
      apiBaseUrl: API,
      crewLimits: DEFAULT_CREW_LIMITS,
      providerKind: kind,
    });
    expect(occurrences(delivered(wrapped), AGENT_VOICE_GUIDELINES)).toBe(1);
    expect(delivered(wrapped)).toContain("so it can proceed.");
    db.close();
  });

  it.each(ProviderKind.literals)(
    "stays available to %s on a resumed session with an unchanged profile",
    (kind) => {
      const { db, thread } = setup(kind);
      const first = wrapPromptForThread({
        db,
        thread,
        userPrompt: "hey",
        apiBaseUrl: API,
        crewLimits: DEFAULT_CREW_LIMITS,
        providerKind: kind,
      });
      updateThreadContextHash(db, thread.id, first.pendingEffects.contextHash!, 0);
      db.prepare(
        "INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json) VALUES ('turn-1', ?, 1, 'hey', 'Hi.', 'completed', ?, ?, '{}')",
      ).run(thread.id, NOW, NOW);
      const resumed = wrapPromptForThread({
        db,
        thread: { ...thread, providerSessionId: "session-1" },
        userPrompt: "status?",
        apiBaseUrl: API,
        crewLimits: DEFAULT_CREW_LIMITS,
        providerKind: kind,
      });
      expect(resumed.pendingEffects.contextHash).toBeUndefined();
      expect(resumed.prompt).toBe("status?");
      // Antigravity takes context as a per-session system prompt; the rest keep it in history.
      if (kind === "antigravity") {
        expect(resumed.systemPromptAppend).toContain(AGENT_VOICE_GUIDELINES);
        expect(resumed.freshSystemPromptAppend).toContain(AGENT_VOICE_GUIDELINES);
      } else {
        expect(resumed.freshSessionPrompt).toContain(AGENT_VOICE_GUIDELINES);
      }
      db.close();
    },
  );

  it("asks for airy prose and numbered bold openers without naming a provider", () => {
    expect(AGENT_VOICE_GUIDELINES).toContain("a blank line between paragraphs");
    expect(AGENT_VOICE_GUIDELINES).toContain(
      "Don't use Markdown headings, nested bullets, or tables",
    );
    expect(AGENT_VOICE_GUIDELINES).toContain("Never use an em dash");
    expect(AGENT_VOICE_GUIDELINES).toContain(
      "\n\nWaiting on you:\n\n1. **What should we start on?** ",
    );
    expect(AGENT_VOICE_GUIDELINES).toContain("Delegate fast, then stop and yield.");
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
    expect(buildSetupStartPrompt(agent)).toContain("with a blank line between them");
    db.close();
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
