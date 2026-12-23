import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import { writeFakeAcpAgent } from "../support/fakeAcpAgent.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const effortOption = (values: ReadonlyArray<string>, currentValue = "default") => ({
  id: "effort",
  category: "thought_level",
  type: "select",
  currentValue,
  options: values.map((value) => ({ value, name: value })),
});

const sessionWith = (currentModel: string, efforts: ReadonlyArray<string>) => ({
  configOptions: [
    {
      id: "model",
      category: "model",
      type: "select",
      currentValue: currentModel,
      options: [
        { value: "go/flash", name: "Flash" },
        { value: "oa/sol", name: "Sol" },
        { value: "or/chat", name: "Chat" },
      ],
    },
    effortOption(efforts),
  ],
});

const variantAgentResults = {
  initialize: { protocolVersion: 1, agentCapabilities: {} },
  "session/new": { sessionId: "s-1", ...sessionWith("go/flash", ["low", "high", "max"]) },
  "session/set_config_option:model=go/flash": sessionWith("go/flash", [
    "low",
    "high",
    "max",
    "default",
  ]),
  "session/set_config_option:model=oa/sol": sessionWith("oa/sol", [
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "default",
  ]),
  "session/set_config_option:model=or/chat": {
    configOptions: sessionWith("or/chat", []).configOptions.slice(0, 1),
  },
  "session/set_config_option": {},
  "session/prompt": { stopReason: "end_turn" },
};

describe("OpenCode per-model variants", () => {
  it("lists each model's own variants as its efforts, defaulting to high", async () => {
    const dir = temp.make("scuttle-opencode-variants-");
    const agent = writeFakeAcpAgent(dir, variantAgentResults);

    const snapshot = await Effect.runPromise(
      createAcpAdapter("opencode").probe(
        fakeProviderConfig("opencode", "opencode", agent.binaryPath),
        { dataDir: dir },
      ),
    );

    expect(
      snapshot.models.map(({ slug, efforts, defaultEffort }) => ({ slug, efforts, defaultEffort })),
    ).toEqual([
      { slug: "go/flash", efforts: ["low", "high", "max"], defaultEffort: "high" },
      {
        slug: "oa/sol",
        efforts: ["low", "medium", "high", "xhigh"],
        defaultEffort: "high",
      },
      { slug: "or/chat", efforts: [], defaultEffort: undefined },
    ]);
  });

  it("keeps one shared effort list for ACP agents whose effort option ignores the model", async () => {
    const dir = temp.make("scuttle-agy-efforts-");
    const agent = writeFakeAcpAgent(dir, variantAgentResults);

    const snapshot = await Effect.runPromise(
      createAcpAdapter("antigravity").probe(
        fakeProviderConfig("antigravity", "antigravity", agent.binaryPath),
        { dataDir: dir },
      ),
    );

    expect(snapshot.models.every((model) => model.efforts.join() === "low,high,max")).toBe(true);
    expect(agent.calls().some((call) => call.method === "session/set_config_option")).toBe(false);
  });

  it("sends the chosen variant after switching to a model that offers it", async () => {
    const dir = temp.make("scuttle-opencode-variant-run-");
    const agent = writeFakeAcpAgent(dir, variantAgentResults);
    const { input } = makeHarnessInput("full-access", {
      config: fakeProviderConfig("opencode", "opencode", agent.binaryPath),
      cwd: dir,
      dataDir: dir,
      model: "oa/sol",
      effort: "xhigh",
    });

    await createAcpAdapter("opencode").runTurn(input);

    const configCalls = agent
      .calls()
      .filter((call) => call.method === "session/set_config_option")
      .map((call) => call.params);
    expect(configCalls).toEqual([
      { sessionId: "s-1", configId: "model", value: "oa/sol" },
      { sessionId: "s-1", configId: "effort", value: "xhigh" },
    ]);
  });

  it("skips a variant the selected model does not offer", async () => {
    const dir = temp.make("scuttle-opencode-variant-skip-");
    const agent = writeFakeAcpAgent(dir, variantAgentResults);
    const { input } = makeHarnessInput("full-access", {
      config: fakeProviderConfig("opencode", "opencode", agent.binaryPath),
      cwd: dir,
      dataDir: dir,
      model: "go/flash",
      effort: "xhigh",
    });

    await createAcpAdapter("opencode").runTurn(input);

    expect(agent.calls().filter((call) => call.method === "session/set_config_option")).toEqual([]);
  });
});
