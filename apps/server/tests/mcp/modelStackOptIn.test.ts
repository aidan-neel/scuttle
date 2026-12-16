import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { type ModelSelection, type ModelTierSize, MODEL_TIER_SIZES } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import {
  readScopedModelTierConfigs,
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import { type CrewHarness, makeCrewHarness } from "../support/crewHarness.ts";

const tierModel = (size: ModelTierSize): ModelSelection => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: `claude-${size}-tier`,
  effort: "low",
});

const EVERY_SIZE = Object.fromEntries(MODEL_TIER_SIZES.map((size) => [size, tierModel(size)]));

describe("the opt-in model stack", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  const delegate = (role: string) =>
    crew.mcp.delegateTask(crew.captain, {
      title: `${role} worker`,
      brief: "Do it",
      role,
      runtime: "local",
    });

  it("is off when the setting was never saved, even with tier rows stored", () => {
    writeModelTierScope(crew.db, { kind: "global" }, EVERY_SIZE);
    expect(readScopedModelTierConfigs(crew.db).enabled).toBe(false);
  });

  it("runs every size on the bot's own model while off, ignoring stored tiers", async () => {
    writeModelTierScope(crew.db, { kind: "global" }, EVERY_SIZE);
    writeModelTierScope(crew.db, { kind: "agent", agentId: crew.agent.id }, EVERY_SIZE);
    const own = crew.agent.modelSelection;
    for (const size of MODEL_TIER_SIZES) {
      const worker = await delegate(size);
      expect(worker).toMatchObject({
        model: own.model,
        providerId: own.providerId,
        modelSource: "model-stack-off",
      });
      expect(worker.warnings ?? []).toEqual([]);
    }
  });

  it("routes each size to its tier once opted in, and stops when turned back off", async () => {
    crew.useStack(EVERY_SIZE);
    for (const size of MODEL_TIER_SIZES) {
      const worker = await delegate(size);
      expect(worker).toMatchObject({ model: `claude-${size}-tier`, modelSource: "role-tier" });
    }
    writeModelStackEnabled(crew.db, false);
    const worker = await delegate("large");
    expect(worker).toMatchObject({
      model: crew.agent.modelSelection.model,
      modelSource: "model-stack-off",
    });
  });

  it("routes custom roles by scope and restores inherited models after a reset", async () => {
    const role = {
      key: "custom:docs",
      name: "Docs",
      description: "Write guides",
      selection: tierModel("medium"),
    };
    crew.useStack({ customRoles: [role] });
    const scope = { kind: "agent", agentId: crew.agent.id } as const;
    writeModelTierScope(crew.db, scope, {
      customRoles: [{ ...role, selection: tierModel("high") }],
    });
    expect(await delegate(role.key)).toMatchObject({
      model: "claude-high-tier",
      modelSource: "role-tier",
    });
    writeModelTierScope(crew.db, scope, {});
    expect(await delegate(role.key)).toMatchObject({ model: "claude-medium-tier" });
    writeModelTierScope(crew.db, { kind: "global" }, {});
    expect(readScopedModelTierConfigs(crew.db).global).toEqual({});
  });

  it("maps legacy role aliases onto the medium, high, and ultra tiers", async () => {
    crew.useStack({
      medium: tierModel("medium"),
      high: tierModel("high"),
      ultra: tierModel("ultra"),
    });
    expect(await delegate("worker")).toMatchObject({ model: "claude-medium-tier" });
    expect(await delegate("coding")).toMatchObject({ model: "claude-high-tier" });
    expect(await delegate("escalation")).toMatchObject({ model: "claude-ultra-tier" });
    expect(await delegate("max")).toMatchObject({ model: "claude-ultra-tier" });
  });

  it("still honors an explicit model while off", async () => {
    const worker = await crew.mcp.delegateTask(crew.captain, {
      title: "Explicit",
      brief: "Do it",
      role: "nano",
      providerId: "claude",
      model: "claude-haiku-5-5",
      runtime: "local",
    });
    expect(worker).toMatchObject({ model: "claude-haiku-5-5", modelSource: "arguments" });
  });
});
