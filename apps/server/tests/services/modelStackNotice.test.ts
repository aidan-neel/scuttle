import { describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { AgentId, ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { commitTurnContextEffects } from "../../src/services/agent/turnContextEffects.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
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

describe("the model stack change notice", () => {
  const temp = useTempDirs();

  const turn = (repoName: string, run: (ctx: TurnContext) => void) =>
    runApp((_events) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const { db } = yield* Sqlite.SqliteDatabase;
        const eventBus = yield* EventBus.EventBus;
        const { agent } = yield* createProjectAgent(temp.gitRepo(repoName).repo, "repo");
        const thread = readThreadById(db, agent.primaryThreadId)!;
        const wrap = () =>
          wrapPromptForThread({
            db,
            thread,
            userPrompt: "Go",
            apiBaseUrl: config.apiBaseUrlRef.url,
          });
        const complete = (effects: ReturnType<typeof wrap>["pendingEffects"]) =>
          commitTurnContextEffects({
            db,
            eventBus,
            threadId: thread.id,
            sessionEpoch: thread.sessionEpoch ?? 0,
            completedAt: new Date().toISOString(),
            effects,
          });
        run({ db, agent, wrap, complete });
      }),
    );

  it("lists what changed, old to new, on the next turn and then never again", async () => {
    await turn("scuttle-notice-", ({ db, wrap, complete }) => {
      writeModelStackEnabled(db, true);
      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      writeModelTierScope(db, { kind: "global" }, { nano: NEXT_NANO, panel: [NANO] });

      const first = wrap();
      expect(first.prompt).toContain(NOTICE_OPEN);
      expect(first.prompt).toContain("model stack: off -> on");
      expect(first.prompt).toContain("nano: not set -> claude/claude-haiku-5-5 effort=low");
      expect(first.prompt).toContain(
        "nano: claude/claude-haiku-5-5 effort=low -> claude/claude-haiku-5-6 effort=low",
      );
      expect(first.prompt).toContain("panel: 0 seats -> claude/claude-haiku-5-5 effort=low");

      expect(wrap().prompt).toContain(NOTICE_OPEN);
      complete(first.pendingEffects);
      expect(wrap().prompt).not.toContain(NOTICE_OPEN);
      expect(wrap().pendingEffects.modelStackSeen).toBeUndefined();
    });
  });

  it("delivers a later change as its own notice", async () => {
    await turn("scuttle-notice-later-", ({ db, wrap, complete }) => {
      writeModelStackEnabled(db, true);
      complete(wrap().pendingEffects);

      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      const next = wrap();
      expect(next.prompt).toContain("nano: not set -> claude/claude-haiku-5-5 effort=low");
      expect(next.prompt).not.toContain("model stack: off -> on");
    });
  });

  it("skips a save that changes nothing and a scope that belongs to another bot", async () => {
    await turn("scuttle-notice-scope-", ({ db, wrap, complete }) => {
      writeModelStackEnabled(db, true);
      writeModelTierScope(db, { kind: "global" }, { nano: NANO });
      complete(wrap().pendingEffects);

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
});

interface TurnContext {
  readonly db: import("bun:sqlite").Database;
  readonly agent: { readonly id: string };
  readonly wrap: () => ReturnType<typeof wrapPromptForThread>;
  readonly complete: (effects: ReturnType<typeof wrapPromptForThread>["pendingEffects"]) => void;
}
