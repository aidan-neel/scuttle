import { expect, it, spyOn } from "bun:test";
import * as Effect from "effect/Effect";
import { createAcpAdapter, handleAcpPermission } from "../../src/providers/acpAdapter.ts";
import { StdioJsonRpcProcess } from "../../src/providers/stdioJsonRpc.ts";
import { writeFakeAcpAgent } from "../support/fakeAcpAgent.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
const adapter = createAcpAdapter("antigravity");

// Reduced from agy acp 1.6.1 on Windows.
const session = {
  sessionId: "session",
  models: {
    currentModelId: "gemini-4-neon-high",
    availableModels: [
      { modelId: "gemini-4-neon-high", name: "Gemini Neon (High)" },
      { modelId: "gemini-4-neon-xhigh", name: "Gemini Neon (XHigh)" },
      { modelId: "gemini-4-carbon-medium", name: "Gemini Carbon (Medium)" },
      { modelId: "gemini-4-carbon-high", name: "Gemini Carbon (High)" },
      { modelId: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
    ],
  },
  configOptions: [
    {
      id: "model",
      currentValue: "gemini-4-neon",
      options: [
        { value: "gemini-4-neon", name: "Gemini Neon" },
        { value: "gemini-4-carbon", name: "Gemini Carbon" },
        { value: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
      ],
    },
    {
      id: "thought_level",
      currentValue: "high",
      options: [
        { value: "high", name: "High" },
        { value: "xhigh", name: "Extra" },
      ],
    },
  ],
  modes: {
    currentModeId: "default",
    availableModes: [{ id: "default" }, { id: "accept-edits" }, { id: "auto" }, { id: "plan" }],
  },
};

const fixture = (errors?: Parameters<typeof writeFakeAcpAgent>[2]) => {
  const cwd = temp.make("scuttle-agy-");
  const agent = writeFakeAcpAgent(
    cwd,
    {
      initialize: { protocolVersion: 1 },
      authenticate: {},
      "session/new": session,
      "session/resume": session,
      "session/set_mode": {},
      "session/prompt": { stopReason: "end_turn" },
    },
    errors,
  );
  const config = fakeProviderConfig("antigravity", "antigravity", agent.binaryPath);
  return {
    cwd,
    config,
    calls: agent.calls,
    probe: () => Effect.runPromise(adapter.probe(config, { dataDir: cwd })),
  };
};

it("limits effort choices to the variants of each Antigravity model", async () => {
  const snap = await fixture().probe();
  expect(snap.status).toBe("ready");
  expect(snap.models.map((m) => [m.slug, m.efforts, m.defaultEffort])).toEqual([
    ["gemini-4-neon", ["high", "xhigh"], "high"],
    ["gemini-4-carbon", ["medium", "high"], "high"],
    ["gemini-pro-orchestrator", [], undefined],
  ]);
});

it("allows for the observed cold Windows ACP startup during discovery", async () => {
  const requests = spyOn(StdioJsonRpcProcess.prototype, "request");
  try {
    expect((await fixture().probe()).status).toBe("ready");
    const init = requests.mock.calls.find(([method]) => method === "initialize");
    expect(init?.[2]).toBeGreaterThan(45_000);
  } finally {
    requests.mockRestore();
  }
});

it("reports missing cached credentials without starting interactive OAuth", async () => {
  const f = fixture({ "session/new": { code: -32000, message: "Authentication required" } });
  expect(await f.probe()).toMatchObject({
    status: "unauthenticated",
    message: expect.stringContaining("Sign in to Antigravity"),
  });
  expect(f.calls().map((c) => c.method)).toEqual(["initialize", "session/new"]);
  const { input } = makeHarnessInput("approval-required", f);
  await expect(adapter.runTurn(input)).rejects.toThrow("Sign in to Antigravity");
});

for (const method of ["initialize", "session/new"]) {
  it(`does not declare Antigravity ready after a failed ${method}`, async () => {
    const f = fixture({ [method]: { code: -32603, message: "ACP failed to start" } });
    expect(await f.probe()).toMatchObject({
      status: "unavailable",
      message: "ACP failed to start",
    });
  });
}

it("stops before prompting when Antigravity rejects the model", async () => {
  const error = { code: -32602, message: "Unknown model ID: scuttle-bad-model" };
  const f = fixture({ "session/set_config_option": error, "session/set_model": error });
  const { input } = makeHarnessInput("full-access", { ...f, model: "scuttle-bad-model" });
  await expect(adapter.runTurn(input)).rejects.toThrow(error.message);
  expect(f.calls().at(-1)?.method).toBe("session/set_config_option");
});

for (const [mode, modeId] of [
  ["auto", "auto"],
  ["auto-accept-edits", "accept-edits"],
] as const) {
  it(`uses native ${mode} on resume and surfaces permissions the agent escalates`, async () => {
    const f = fixture();
    const { input, events } = makeHarnessInput(mode, { ...f, providerSessionId: "session" });
    await adapter.runTurn(input);
    expect(f.calls()).toContainEqual({
      method: "session/set_mode",
      params: { sessionId: "session", modeId },
    });
    const answer = handleAcpPermission(input, 1, {
      toolCall: {
        name: "edit_file",
        status: "pending",
        kind: "edit",
        title: "File fruit.txt",
        content: [{ type: "diff", path: "fruit.txt", oldText: "nectarine", newText: "orange" }],
      },
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    });
    const approval = events.at(-1);
    expect(approval?.kind).toBe("approval.requested");
    if (approval?.kind === "approval.requested") approval.resolve({ optionId: "deny" });
    expect(await answer).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
  });
}
