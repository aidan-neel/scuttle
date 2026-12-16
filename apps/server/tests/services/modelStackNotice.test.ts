import { describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { AgentId, ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { commitAcceptedPromptEffects } from "../../src/services/agent/turnContextEffects.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { createProjectAgent, runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const model = (slug: string): ModelSelection => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: slug,
  effort: "low",
});

const NANO = model("claude-haiku-5-5");
const NEXT_NANO = model("claude-haiku-5-6");
const NOTICE_OPEN = "<scuttle_model_stack_changes>";

const noticeOf = (prompt: string): ReadonlyArray<string> | null => {
  const block =
    /<scuttle_model_stack_changes>\n[^\n]*\n([\s\S]*?)\n<\/scuttle_model_stack_changes>/.exec(
      prompt,
    );
  return block?.[1]?.split("\n") ?? null;
};

describe("the model stack change notice", () => {
  const temp = useTempDirs();

  const turn = (repoName: string, run: (ctx: TurnContext) => void) =>
    runApp((_events) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const { db } = yield* Sqlite.SqliteDatabase;
        const { agent } = yield* createProjectAgent(temp.gitRepo(repoName).repo, "repo");
        const thread = readThreadById(db, agent.primaryThreadId)!;
        const wrap = () =>
          wrapPromptForThread({
            db,
            thread,
            userPrompt: "Go",
            apiBaseUrl: config.apiBaseUrlRef.url,
          });
        const accept = (effects: ReturnType<typeof wrap>["pendingEffects"]) =>
          commitAcceptedPromptEffects(db, effects);
        run({ db, agent, wrap, accept });
      }),
    );

  it("shows the net change on the next turn and then never again", async () => {
    await turn("scuttle-notice-", ({ db, wrap, accept }) => {
      writeModelStackEnabled(db, true);
      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      writeModelTierScope(db, { kind: "global" }, { nano: NEXT_NANO, panel: [NANO] });

      const first = wrap();
      expect(noticeOf(first.prompt)).toEqual([
        "Model stack:",
        "- turned on",
        "Global:",
        "- medium: not set -> claude/claude-haiku-5-6 effort=low",
        "- panel is now: claude/claude-haiku-5-5 effort=low",
      ]);

      expect(wrap().prompt).toContain(NOTICE_OPEN);
      accept(first.pendingEffects);
      expect(wrap().prompt).not.toContain(NOTICE_OPEN);
      expect(wrap().pendingEffects.modelStackSeen).toBeUndefined();
    });
  });

  it("shows nothing when the edits since the last turn cancel out", async () => {
    await turn("scuttle-notice-revert-", ({ db, wrap, accept }) => {
      writeModelStackEnabled(db, true);
      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      accept(wrap().pendingEffects);

      writeModelTierScope(db, { kind: "global" }, { nano: NEXT_NANO, panel: [NANO] });
      writeModelStackEnabled(db, false);
      writeModelStackEnabled(db, true);
      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      expect(wrap().prompt).not.toContain(NOTICE_OPEN);

      writeModelTierScope(db, { kind: "global" }, { nano: NEXT_NANO });
      expect(noticeOf(wrap().prompt)).toEqual([
        "Global:",
        "- medium: claude/claude-haiku-5-5 effort=low -> claude/claude-haiku-5-6 effort=low",
      ]);
    });
  });

  it("gives each bot its own net change since its own last turn", async () => {
    await runApp((_events) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const { db } = yield* Sqlite.SqliteDatabase;
        const wrapFor = (threadId: string) => () =>
          wrapPromptForThread({
            db,
            thread: readThreadById(db, threadId)!,
            userPrompt: "Go",
            apiBaseUrl: config.apiBaseUrlRef.url,
          });
        const first = yield* createProjectAgent(temp.gitRepo("scuttle-notice-a-").repo, "a");
        const second = yield* createProjectAgent(temp.gitRepo("scuttle-notice-b-").repo, "b");
        const wrapFirst = wrapFor(first.agent.primaryThreadId);
        const wrapSecond = wrapFor(second.agent.primaryThreadId);
        writeModelStackEnabled(db, true);
        writeModelTierScope(db, { kind: "global" }, { nano: NANO });
        commitAcceptedPromptEffects(db, wrapFirst().pendingEffects);

        writeModelTierScope(db, { kind: "global" }, { nano: NEXT_NANO });
        writeModelTierScope(db, { kind: "agent", agentId: second.agent.id }, { small: NANO });

        expect(noticeOf(wrapFirst().prompt)).toEqual([
          "Global:",
          "- medium: claude/claude-haiku-5-5 effort=low -> claude/claude-haiku-5-6 effort=low",
        ]);
        expect(noticeOf(wrapSecond().prompt)).toEqual([
          "Model stack:",
          "- turned on",
          "Global:",
          "- medium: not set -> claude/claude-haiku-5-6 effort=low",
          "This agent:",
          "- medium: not set -> claude/claude-haiku-5-5 effort=low",
        ]);
      }),
    );
  });

  it("delivers a later change as its own notice", async () => {
    await turn("scuttle-notice-later-", ({ db, wrap, accept }) => {
      writeModelStackEnabled(db, true);
      accept(wrap().pendingEffects);

      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      const next = wrap();
      expect(noticeOf(next.prompt)).toEqual([
        "Global:",
        "- medium: not set -> claude/claude-haiku-5-5 effort=low",
      ]);
    });
  });

  it("skips a save that changes nothing and a scope that belongs to another bot", async () => {
    await turn("scuttle-notice-scope-", ({ db, wrap, accept }) => {
      writeModelStackEnabled(db, true);
      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      accept(wrap().pendingEffects);

      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      writeModelStackEnabled(db, true);
      writeModelTierScope(
        db,
        { kind: "agent", agentId: AgentId.make("someone-else") },
        { nano: NEXT_NANO },
      );
      expect(wrap().prompt).not.toContain(NOTICE_OPEN);
    });
  });

  it("announces turning the stack off to agents and plain threads, then marks each cursor seen", async () => {
    await runApp((_events) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const { db } = yield* Sqlite.SqliteDatabase;
        const { project, agent } = yield* createProjectAgent(
          temp.gitRepo("scuttle-notice-off-").repo,
          "off",
        );
        const threads = yield* ThreadService.ThreadService;
        const plain = yield* threads.createIdle({
          projectId: project.id,
          title: "Plain",
          runtime: "local",
          branch: "main",
          modelSelection: NANO,
        });
        const wrapAgent = () =>
          wrapPromptForThread({
            db,
            thread: readThreadById(db, agent.primaryThreadId)!,
            userPrompt: "Go",
            apiBaseUrl: config.apiBaseUrlRef.url,
          });
        const wrapPlain = () =>
          wrapPromptForThread({
            db,
            thread: readThreadById(db, plain.id)!,
            userPrompt: "Go",
            apiBaseUrl: config.apiBaseUrlRef.url,
          });
        writeModelStackEnabled(db, true);
        writeModelTierScope(db, { kind: "global" }, { nano: NANO });
        commitAcceptedPromptEffects(db, wrapAgent().pendingEffects);
        commitAcceptedPromptEffects(db, wrapPlain().pendingEffects);

        writeModelStackEnabled(db, false);
        writeModelTierScope(db, { kind: "project", projectId: project.id }, { small: NANO });
        const agentNext = wrapAgent();
        const plainNext = wrapPlain();
        for (const prompt of [agentNext.prompt, plainNext.prompt]) {
          expect(prompt).toContain("The user turned the model stack OFF, so");
          expect(prompt).toContain("role-tier model mappings no longer apply");
          expect(prompt).toContain(
            "every delegated worker now runs on the agent's own model unless explicitly overridden",
          );
          expect(prompt).toContain("must ignore earlier role-tier mappings from previous turns");
          expect(noticeOf(prompt)?.slice(0, 2)).toEqual(["Model stack:", "- turned off"]);
        }
        expect(agentNext.pendingEffects.modelStackSeen).toBeDefined();
        expect(plainNext.pendingEffects.modelStackSeen).toBeDefined();
        commitAcceptedPromptEffects(db, agentNext.pendingEffects);
        commitAcceptedPromptEffects(db, plainNext.pendingEffects);
        expect(wrapAgent().prompt).not.toContain(NOTICE_OPEN);
        expect(wrapPlain().prompt).not.toContain(NOTICE_OPEN);
        expect(wrapPlain().pendingEffects.modelStackSeen).toBeUndefined();
      }),
    );
  });
});

interface TurnContext {
  readonly db: import("bun:sqlite").Database;
  readonly agent: { readonly id: string };
  readonly wrap: () => ReturnType<typeof wrapPromptForThread>;
  readonly accept: (effects: ReturnType<typeof wrapPromptForThread>["pendingEffects"]) => void;
}
