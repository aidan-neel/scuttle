import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { makeCursorAdapter } from "../../src/providers/cursorAdapter.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { writeFakeAcpAgent } from "../support/fakeAcpAgent.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const effort = (value: string) => ({ id: value, value, label: value });
const MODELS = {
  currentModelId: "grok-4.6",
  availableModels: [
    {
      modelId: "grok-4.6",
      name: "Grok 4.6",
      _meta: {
        totalContextTokens: 500_000,
        reasoningEffort: "high",
        reasoningEfforts: ["xhigh", "high", "low"].map(effort),
      },
    },
    { modelId: "grok-lite", name: "Grok Lite", _meta: { totalContextTokens: 200_000 } },
  ],
};
const SESSION = {
  sessionId: "s1",
  models: MODELS,
  configOptions: [
    {
      id: "model",
      category: "model",
      currentValue: "grok-4.6",
      options: [{ value: "grok-4.6" }, { value: "grok-lite" }],
    },
    {
      id: "reasoning_effort",
      category: "thought_level",
      currentValue: "high",
      options: [{ value: "xhigh" }, { value: "high" }, { value: "low" }],
    },
  ],
};

const initialized = (defaultAuthMethodId: string | null) => ({
  agentCapabilities: { mcpCapabilities: { http: true } },
  _meta: { defaultAuthMethodId, modelState: MODELS },
});

const PROMPT_RESULT = {
  stopReason: "end_turn",
  _meta: {
    totalTokens: 150,
    inputTokens: 120,
    outputTokens: 30,
    cachedReadTokens: 20,
    usage: { totalTokens: 300, inputTokens: 240, outputTokens: 60, cachedReadTokens: 40 },
  },
};

const update = (fields: Record<string, unknown>, sessionId = "s1") => ({
  method: "session/update",
  params: { sessionId, update: fields },
});
const say = (text: string, sessionId?: string) =>
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } }, sessionId);

const permission = (id: number, toolCall: Record<string, unknown>) => ({
  id,
  method: "session/request_permission",
  params: {
    sessionId: "s1",
    toolCall: { toolCallId: `c${id}`, ...toolCall },
    options: [
      { optionId: "always", name: "Always", kind: "allow_always" },
      { optionId: "once", name: "Once", kind: "allow_once" },
      { optionId: "no", name: "No", kind: "reject_once" },
    ],
  },
});
const mcpInput = (tool: string, input: Record<string, unknown> = {}) => ({
  variant: "UseTool",
  tool_name: `scuttle__${tool}`,
  tool_input: input,
});

type AgentOptions = {
  readonly auth?: string | null;
  readonly results?: Readonly<Record<string, unknown>>;
  readonly errors?: Parameters<typeof writeFakeAcpAgent>[2];
  readonly prompt?: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly env?: Record<string, string>;
  readonly status?: number;
};

const makeGrok = (options: AgentOptions = {}) => {
  const dir = temp.make("scuttle-grok-");
  const fake = writeFakeAcpAgent(
    dir,
    {
      initialize: initialized(options.auth === undefined ? "cached_token" : options.auth),
      "session/new": SESSION,
      "session/resume": SESSION,
      "session/set_config_option": SESSION,
      "session/prompt": PROMPT_RESULT,
      ...options.results,
    },
    options.errors,
    { "session/prompt": options.prompt ?? [say("Hello")] },
  );
  const config = {
    ...fakeProviderConfig("cursor", "cursor", fake.binaryPath),
    launchArgs: "--verbose",
    env: { XAI_API_KEY: "", ...options.env },
  };
  const requests: string[] = [];
  const request = (async (url: string) => {
    requests.push(String(url));
    return new Response("{}", { status: options.status ?? 200 });
  }) as unknown as typeof fetch;
  const adapter = makeCursorAdapter(request);

  return {
    ...fake,
    requests,
    paramsOf: (method: string) => fake.calls().find((call) => call.method === method)?.params,
    probe: (defaultModel?: string) =>
      Effect.runPromise(
        adapter.probe({ ...config, ...(defaultModel ? { defaultModel } : {}) }, { dataDir: dir }),
      ),
    turn: async (
      mode: Parameters<typeof makeHarnessInput>[0] = "approval-required",
      overrides: Parameters<typeof makeHarnessInput>[1] = {},
      answer = "once",
    ) => {
      const events: HarnessEvent[] = [];
      const { input } = makeHarnessInput(mode, {
        config,
        cwd: dir,
        dataDir: dir,
        model: "grok-4.6",
        emit: (event) => {
          events.push(event);
          if (event.kind === "approval.requested") event.resolve({ optionId: answer });
        },
        ...overrides,
      });
      return { events, result: await adapter.runTurn(input) };
    },
  };
};

const approvals = (events: ReadonlyArray<HarnessEvent>) =>
  events.flatMap((event) => (event.kind === "approval.requested" ? [event] : []));

describe("Grok Build probe", () => {
  it("reads sign-in, models, and per-model efforts without opening a session", async () => {
    const grok = makeGrok();
    const snapshot = await grok.probe("grok-lite");

    expect(snapshot).toMatchObject({
      status: "ready",
      version: "1.2.3",
      defaultModel: "grok-lite",
    });
    expect(snapshot.models).toEqual([
      {
        slug: "grok-4.6",
        name: "Grok 4.6",
        isDefault: true,
        efforts: ["low", "high", "xhigh"],
        defaultEffort: "high",
      },
      { slug: "grok-lite", name: "Grok Lite", efforts: [] },
    ]);
    expect(grok.calls().map((call) => call.method)).toEqual(["initialize"]);
    expect(grok.launches()).toEqual([
      ["--verbose", "--no-auto-update", "agent", "--no-leader", "stdio"],
    ]);
    expect(grok.requests).toEqual([]);
  });

  it("replaces a saved default that Grok no longer offers", async () => {
    expect((await makeGrok().probe("grok-4.7")).defaultModel).toBe("grok-4.6");
  });

  it("asks for a sign-in when Grok has no credential", async () => {
    const snapshot = await makeGrok({ auth: null }).probe();
    expect(snapshot.status).toBe("unauthenticated");
    expect(snapshot.message).toContain("grok login");
  });

  it("checks an API key with xAI and reports a rejected one", async () => {
    const env = { XAI_API_KEY: "xai-fixture-token-0001" };
    const accepted = makeGrok({ auth: "xai.api_key", env });
    expect((await accepted.probe()).status).toBe("ready");
    expect(accepted.requests).toHaveLength(1);

    const rejected = await makeGrok({ auth: "xai.api_key", env, status: 401 }).probe();
    expect(rejected.status).toBe("unauthenticated");
    expect(rejected.message).toContain("xAI rejected the key");
  });

  it("is unavailable when the CLI cannot start its agent", async () => {
    const snapshot = await makeGrok({
      errors: { initialize: { code: -32603, message: "agent failed" } },
    }).probe();
    expect(snapshot).toMatchObject({ status: "unavailable", message: "agent failed" });
  });
});

describe("Grok Build turn", () => {
  it("passes Scuttle's tools, model, and effort, and reports usage", async () => {
    const grok = makeGrok();
    const { events, result } = await grok.turn("approval-required", {
      model: "grok-lite",
      effort: "xhigh",
      mcpServer: {
        url: "http://127.0.0.1:1/mcp",
        authorizationHeader: "Bearer t",
        threadId: "t1",
        offersQuestionTool: true,
      },
    });

    expect(grok.paramsOf("session/new")).toMatchObject({
      mcpServers: [{ type: "http", name: "scuttle", url: "http://127.0.0.1:1/mcp" }],
      _meta: { yoloMode: false, autoMode: false },
    });
    expect(
      grok
        .calls()
        .filter((call) => call.method === "session/set_config_option")
        .map((call) => call.params),
    ).toEqual([
      { sessionId: "s1", configId: "model", value: "grok-lite" },
      { sessionId: "s1", configId: "reasoning_effort", value: "xhigh" },
    ]);
    expect(events).toEqual([
      { kind: "session", providerSessionId: "s1" },
      { kind: "assistant.delta", text: "Hello" },
    ]);
    expect(result).toMatchObject({
      providerSessionId: "s1",
      usage: {
        inputTokens: 100,
        outputTokens: 30,
        cacheReadTokens: 20,
        contextWindowTokens: 200_000,
      },
      turnTotals: { inputTokens: 200, outputTokens: 60, cacheReadTokens: 40 },
    });
  });

  it("starts over instead of loading a session it cannot resume", async () => {
    const grok = makeGrok({
      errors: { "session/resume": { code: -32603, message: "Path not found." } },
    });
    await grok.turn("auto", { providerSessionId: "gone", freshSessionPrompt: "whole story" });

    expect(grok.calls().map((call) => call.method)).toEqual([
      "initialize",
      "session/resume",
      "session/new",
      "session/prompt",
    ]);
    expect(grok.paramsOf("session/prompt")).toMatchObject({
      prompt: [{ type: "text", text: "whole story" }],
    });
  });

  it("names the models on offer when the chosen one is not", async () => {
    await expect(makeGrok().turn("auto", { model: "grok-4.7" })).rejects.toThrow(
      "Grok Build does not offer grok-4.7. Choose one of: grok-4.6, grok-lite.",
    );
  });

  it("explains a missing sign-in and passes on xAI's reason for a failure", async () => {
    const signedOut = makeGrok({
      errors: { "session/new": { code: -32000, message: "Authentication required" } },
    });
    await expect(signedOut.turn()).rejects.toThrow("grok login");

    const limited = makeGrok({
      errors: {
        "session/prompt": { code: -32003, message: "Rate limited", data: "out of credits" },
      },
    });
    await expect(limited.turn()).rejects.toThrow("Rate limited: out of credits");
  });

  it("keeps subagent text out of the reply", async () => {
    const { events } = await makeGrok({ prompt: [say("inner", "child"), say("outer")] }).turn();
    expect(events.filter((event) => event.kind === "assistant.delta")).toEqual([
      { kind: "assistant.delta", text: "outer" },
    ]);
  });

  it("labels built-in and MCP tool calls", async () => {
    const { events } = await makeGrok({
      prompt: [
        update({
          sessionUpdate: "tool_call",
          toolCallId: "t1",
          title: "read_file",
          rawInput: { target_file: "/repo/src/a.ts" },
          _meta: { "x.ai/tool": { name: "read_file", kind: "read" } },
        }),
        update({
          sessionUpdate: "tool_call",
          toolCallId: "t2",
          title: "use_tool",
          rawInput: mcpInput("scuttle_send_to_user", { message: "hi" }),
        }),
        update({
          sessionUpdate: "tool_call_update",
          toolCallId: "t2",
          status: "completed",
          rawOutput: { type: "MCP", output: { OkayOutput: "sent" } },
        }),
      ],
    }).turn();

    expect(events).toContainEqual(
      expect.objectContaining({ key: "t1", activityKind: "file", label: "Read src/a.ts" }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({ key: "t2", label: "Messaged the user" }),
    );
    expect(events).toContainEqual({
      kind: "activity.output",
      key: "t2",
      text: "sent",
      mode: "replace",
    });
  });
});

describe("Grok Build approvals", () => {
  const command = permission(1, {
    kind: "execute",
    title: "Execute `rm x`",
    rawInput: { command: "rm x" },
  });
  const speech = permission(2, { kind: "other", rawInput: mcpInput("scuttle_send_to_user") });
  const memory = permission(3, { kind: "other", rawInput: mcpInput("scuttle_memory_list") });
  const merge = permission(4, { kind: "other", rawInput: mcpInput("scuttle_pr_merge") });
  const once = { outcome: { outcome: "selected", optionId: "once" } };

  it("asks about commands and risky Scuttle tools but not safe ones", async () => {
    const grok = makeGrok({ prompt: [command, speech, memory, merge] });
    const { events } = await grok.turn("approval-required", {}, "no");

    const titles = approvals(events).map((event) => event.title);
    expect(titles).toHaveLength(2);
    expect(titles[0]).toBe("Execute `rm x`");
    expect(titles[1]).toStartWith("Approve Scuttle:");
    expect(grok.paramsOf("reply:1")).toEqual({ outcome: { outcome: "selected", optionId: "no" } });
    expect(grok.paramsOf("reply:2")).toEqual(once);
    expect(grok.paramsOf("reply:3")).toEqual(once);
  });

  it("runs commands unasked in full access, but asks while planning", async () => {
    const full = makeGrok({ prompt: [command] });
    expect(approvals((await full.turn("full-access")).events)).toEqual([]);
    expect(full.paramsOf("reply:1")).toEqual(once);

    const planning = await makeGrok({ prompt: [command, speech, memory] }).turn("full-access", {
      interactionMode: "plan",
    });
    expect(approvals(planning.events).map((event) => event.requestId)).toEqual(["1", "3"]);
  });

  it("shows a plan for approval and tells Grok the answer", async () => {
    const plan = { id: 9, method: "_x.ai/exit_plan_mode", params: { planContent: "1. Do it" } };
    const approved = makeGrok({ prompt: [plan] });
    const { events } = await approved.turn("full-access", { interactionMode: "plan" }, "allow");
    expect(approvals(events)).toMatchObject([{ title: "Approve plan", description: "1. Do it" }]);
    expect(approved.paramsOf("reply:9")).toEqual({ outcome: "approved" });

    const denied = makeGrok({ prompt: [plan] });
    await denied.turn("approval-required", {}, "deny");
    expect(denied.paramsOf("reply:9")).toEqual({ outcome: "cancelled" });
  });

  it("refuses requests it does not know", async () => {
    const grok = makeGrok({ prompt: [{ id: 5, method: "_x.ai/unknown", params: {} }] });
    await grok.turn();
    expect(grok.paramsOf("reply:5")).toMatchObject({
      message: "Method not handled: _x.ai/unknown",
    });
  });

  it("stops on abort and keeps the session", async () => {
    const controller = new AbortController();
    const { result } = await makeGrok({ prompt: [command] }).turn("approval-required", {
      signal: controller.signal,
      emit: (event) => {
        if (event.kind === "approval.requested") controller.abort();
      },
    });
    expect(result).toEqual({ interrupted: true, providerSessionId: "s1" });
  });
});
