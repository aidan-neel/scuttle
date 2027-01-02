import { describe, expect, it } from "bun:test";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { ALL_EFFORT_LEVELS } from "../../src/providers/catalog.ts";
import { museModel } from "../../src/providers/museSession.ts";
import { museAdapter } from "../../src/providers/museAdapter.ts";
import {
  getAuthRuntimeSpec,
  parseMuseAccountHint,
} from "../../src/providers/providerAuthCatalog.ts";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { materializeProviderRuntime } from "../../src/providers/shadowHomes.ts";
import { fakeMuse } from "../support/fakeMuse.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
const setup = (scenario?: string) => {
  const dir = temp.make("scuttle-muse-");
  const { config, calls } = fakeMuse(dir, scenario);
  const { input, events } = makeHarnessInput("approval-required", {
    config,
    cwd: dir,
    dataDir: dir,
    model: "ember",
    effort: "low",
  });

  return {
    input,
    events,
    calls,
    probe: () => Effect.runPromise(museAdapter.probe(config, { dataDir: dir })),
  };
};

describe("Muse Server Protocol", () => {
  it("keeps the wire model id and shows a readable name for slug-only labels", () => {
    const modelId = "muse-wonder-1.0";
    const input = { modelId, displayLabel: modelId, isDefault: true };
    expect(museModel(input)).toMatchObject({ slug: modelId, name: "Muse Wonder 1.0" });
    expect(museModel({ ...input, displayLabel: "Wonder Preview" }).name).toBe("Wonder Preview");
    expect(museModel({ ...input, displayLabel: "", modelId: "muse-ember-1.1" }).name).toBe(
      "Muse Ember 1.1",
    );
  });

  it("initializes before listing models and keeps the advertised effort tiers", async () => {
    expect(getHarnessAdapter("muse")).toBe(museAdapter);
    const { probe, calls } = setup();
    const snapshot = await probe();
    expect(snapshot).toMatchObject({
      status: "ready",
      version: "1.5.0",
      models: [
        {
          slug: "ember",
          name: "Ember",
          isDefault: true,
          efforts: ["low", "high"],
          defaultEffort: "low",
        },
        { slug: "spark", name: "Spark", isDefault: false, efforts: ALL_EFFORT_LEVELS },
      ],
    });
    expect(calls()).toEqual([
      expect.objectContaining({
        method: "initialize",
        params: expect.objectContaining({
          capabilities: { requestedCapabilities: ["sessionMcp"], userInputDialogs: true },
        }),
      }),
      { jsonrpc: "2.0", method: "initialized" },
      expect.objectContaining({ method: "model/list" }),
    ]);
  });

  it("distinguishes a missing executable from a signed-out Meta account", async () => {
    const { probe, input } = setup("signed-out");
    const missing = await Effect.runPromise(
      museAdapter.probe({ ...input.config, binaryPath: NodePath.join(input.cwd, "missing") }),
    );
    expect(missing.status).toBe("unavailable");
    expect(missing.resolvedPath).toBeUndefined();
    expect(await probe()).toMatchObject({
      status: "unauthenticated",
      message: expect.stringContaining("muse login"),
    });
  });

  it("isolates shadow credentials and accepts an explicit instance key", () => {
    const dir = temp.make("muse-shadow-");
    const config = { kind: "muse", instanceId: "m", dataDir: dir, shadowHomePath: dir } as const;
    const options = { baseEnv: { META_API_KEY: "inherited" } };
    const { env } = materializeProviderRuntime(config, options);
    expect(env.META_API_KEY).toBeUndefined();
    expect(env.XDG_DATA_HOME).toBe(NodePath.join(dir, "data"));
    expect(
      materializeProviderRuntime({ ...config, env: { META_API_KEY: "explicit" } }, options).env
        .META_API_KEY,
    ).toBe("explicit");
  });

  it("starts a session with MCP, sends images and reports deltas, activities and token counts once", async () => {
    const { input, events, calls } = setup();
    let receipts = 0;
    const result = await museAdapter.runTurn({
      ...input,
      onPromptReceived: () => {
        receipts++;
      },
      mcpServer: {
        url: "http://localhost/mcp",
        authorizationHeader: "test",
        threadId: "t",
        offersQuestionTool: true,
      },
      resolvedAttachments: [
        {
          id: "i",
          name: "i.png",
          path: "i.png",
          bytes: Uint8Array.of(1, 2),
          mimeType: "image/png",
        },
      ],
    });

    expect(receipts).toBe(1);
    expect(calls()[2]).toMatchObject({
      method: "session/start",
      params: {
        commandId: expect.stringMatching(/^[\da-f-]{14}7/),
        workspaceRoot: input.cwd,
        modelId: "ember",
        approvalMode: "promptUnmatched",
        config: {
          mcpServers: {
            scuttle: { transport: "streamableHttp", headers: { Authorization: "test" } },
          },
        },
      },
    });
    expect(calls()[3]).toMatchObject({
      method: "turn/start",
      params: {
        sessionId: "s1",
        reasoningEffort: "low",
        input: [
          { type: "image", mediaType: "image/png", base64Data: "AQI=" },
          { type: "text", text: "go" },
        ],
      },
    });
    expect(events.filter((e) => e.kind === "assistant.delta").map((e) => e.text)).toEqual([
      "Hel",
      "lo",
    ]);
    expect(events).toContainEqual({ kind: "thinking.delta", text: "Thinking" });
    expect(events.filter((e) => e.kind === "activity.started").map((e) => e.activityKind)).toEqual([
      "command",
      "file",
      "search",
    ]);
    expect(events).toContainEqual({
      kind: "activity.output",
      key: "cmd",
      text: "root",
      mode: "replace",
    });
    expect(events).toContainEqual(
      expect.objectContaining({ kind: "activity.updated", key: "cmd", status: "completed" }),
    );
    expect(result).toMatchObject({
      providerSessionId: "s1",
      finalText: "Hello",
      usage: { contextWindowTokens: 8192 },
      turnTotals: { inputTokens: 25, cacheReadTokens: 5, outputTokens: 8 },
    });
  });

  it("resumes with the current model and resets a previously permissive session before starting", async () => {
    const { input, calls, events } = setup();
    await museAdapter.runTurn({ ...input, providerSessionId: "s1" });
    expect(calls()[2]).toMatchObject({
      method: "session/resume",
      params: { sessionId: "s1", modelId: "ember" },
    });
    expect(calls()[3]).toMatchObject({
      method: "session/setApprovalMode",
      params: { mode: "promptUnmatched" },
    });
    expect(calls()[4]).toMatchObject({ method: "turn/start" });
    expect(events.some((e) => e.kind === "session")).toBe(false);
  });

  it("restores the fresh prompt when the saved session is missing", async () => {
    const { input, calls, events } = setup("missing");
    await museAdapter.runTurn({
      ...input,
      providerSessionId: "missing",
      freshSessionPrompt: "history",
    });
    expect(events).toContainEqual({ kind: "session", providerSessionId: "s1" });
    expect(calls()[4]).toMatchObject({
      method: "turn/start",
      params: { input: [{ type: "text", text: "history" }] },
    });
  });

  it.each([true, false])(
    "receipts precede decisions and user input settlement with dismissal %s",
    async (dismissed) => {
      const { input, calls } = setup("interactive");
      await museAdapter.runTurn({
        ...input,
        emit: (event) => {
          if (event.kind !== "approval.requested") return;
          if (event.approvalKind === "permission") event.resolve({ optionId: "yes", dismissed });
          else event.resolve({ optionId: "", answers: { color: "Blue" }, dismissed });
        },
      });

      const frames = calls().slice(4);
      expect(frames[0]).toEqual({ jsonrpc: "2.0", id: "permission", result: {} });
      expect(frames[1]).toMatchObject({
        method: "approval/decide",
        params: {
          approvalId: "a1",
          requirementId: { approvalId: "a1", sourceIndex: 3 },
          choiceId: dismissed ? "no" : "yes",
        },
      });
      expect(frames[2]).toEqual({ jsonrpc: "2.0", id: "question", result: {} });
      if (dismissed)
        expect(frames[3]).toMatchObject({
          method: "userInput/cancel",
          params: { userInputId: "q1" },
        });
      else
        expect(frames[3]).toMatchObject({
          method: "userInput/answer",
          params: { userInputId: "q1", answers: [{ questionId: "color", selectedLabel: "Blue" }] },
        });
    },
  );

  it("sends turn/interrupt before stopping the process on abort", async () => {
    const { input, calls } = setup("wait");
    const controller = new AbortController();
    const result = await museAdapter.runTurn({
      ...input,
      signal: controller.signal,
      emit: (event) => {
        if (event.kind === "assistant.delta") controller.abort();
      },
    });
    expect(result.interrupted).toBe(true);
    expect(calls().at(-1)).toMatchObject({
      method: "turn/interrupt",
      params: { sessionId: "s1", turnId: "t1" },
    });
  });

  it("propagates failed terminal messages", async () => {
    const { input } = setup("fail");
    await expect(museAdapter.runTurn(input)).rejects.toThrow("model unavailable");
  });
});

describe("Muse Code account hint", () => {
  it("reads the plan tier from `muse usage --json`", () => {
    const output = JSON.stringify({
      allowance: { tier: "Muse Code High Usage", remaining: 3 },
      schemaVersion: 1,
    });

    expect(parseMuseAccountHint(output)).toBe("Muse Code High Usage");
    expect(getAuthRuntimeSpec("muse").accountHint?.args).toEqual(["usage", "--json"]);
  });

  it("returns no hint for output it cannot read", () => {
    expect(parseMuseAccountHint("not logged in: run `muse login` first")).toBeNull();
  });
});
