import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ModelTierService from "../../src/services/ModelTierService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const model = (slug: string): ModelSelection => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: slug,
  effort: "low",
});

const OLD = model("claude-old-medium");
const NEW = model("claude-new-medium");
const NOTICE_OPEN = "<scuttle_model_stack_changes>";

describe("a model stack change during a bot's turn", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  const setGlobal = (config: { readonly medium: ModelSelection }) =>
    crew.run(
      Effect.gen(function* () {
        const tiers = yield* ModelTierService.ModelTierService;
        return yield* tiers.setScope({ kind: "global" }, config);
      }),
    );

  const lastTurnCompleted = () =>
    until(async () => (await crew.turns()).at(-1)?.status === "completed");

  const say = async (prompt: string) => {
    await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt }));
    await lastTurnCompleted();
    return crew.inputs.at(-1)!;
  };

  it("leaves the running turn alone and shows the net change once on the next turn", async () => {
    crew.useStack({ medium: OLD });
    await say("Warm up");

    const release = crew.holdTurns();
    await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Long task" }));
    await until(() => crew.inputs.length === 2);
    const running = crew.inputs[1]!;
    for (const medium of [NEW, OLD, NEW]) await setGlobal({ medium });
    await Bun.sleep(100);

    expect(running.signal.aborted).toBe(false);
    expect(crew.inputs).toHaveLength(2);
    expect((await crew.turns()).map((turn) => turn.userMessage)).toEqual(["Warm up", "Long task"]);
    release();
    await lastTurnCompleted();
    await Bun.sleep(100);
    expect(crew.inputs).toHaveLength(2);

    const next = await say("Next");
    const prompt = `${next.prompt}\n${next.freshSessionPrompt ?? ""}`;
    expect(prompt).toContain(NOTICE_OPEN);
    expect(prompt).toContain(
      "- medium: claude/claude-old-medium effort=low -> claude/claude-new-medium effort=low",
    );
    const after = await say("And again");
    expect(`${after.prompt}\n${after.freshSessionPrompt ?? ""}`).not.toContain(NOTICE_OPEN);
  });

  it("runs the next delegation on the new model while a running worker keeps its own", async () => {
    crew.useStack({ medium: OLD });
    const delegate = (title: string) =>
      crew.mcp.delegateTask(crew.captain, {
        title,
        brief: title,
        role: "medium",
        runtime: "local",
      });

    const before = await delegate("before");
    await crew.started("before");
    await setGlobal({ medium: NEW });
    const after = await delegate("after");

    expect(before).toMatchObject({ model: OLD.model, modelSource: "role-tier" });
    expect(after).toMatchObject({ model: NEW.model, modelSource: "role-tier" });
    const runningWorker = readThreadById(crew.db, ThreadId.make(before.childThreadId));
    expect(runningWorker?.modelSelection.model).toBe(OLD.model);
    crew.finish("before");
    crew.finish("after");
  });
});
