import { expect, it } from "bun:test";
import * as NodePath from "node:path";
import { McpServerId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import { defaultProviderConfigs } from "../../src/providers/catalog.ts";
import { deriveAuthStatus, getAuthCapabilities } from "../../src/providers/providerAuthCatalog.ts";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { materializeProviderRuntime } from "../../src/providers/shadowHomes.ts";
import { writeFakeFx } from "../support/fakeFx.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
const adapter = createAcpAdapter("fx");
const fixture = (scenario?: string) => {
  const f = writeFakeFx(temp.make("scuttle-fx-"), scenario);
  return { ...f, probe: () => Effect.runPromise(adapter.probe(f.config, f)) };
};

it("registers fx.sh and detects its version, active model and per-model efforts without opening a session", async () => {
  expect(defaultProviderConfigs()).toContainEqual(
    expect.objectContaining({ kind: "fx", name: "fx.sh" }),
  );
  expect(getHarnessAdapter("fx").kind).toBe("fx");
  const f = fixture();
  expect(await f.probe()).toMatchObject({
    status: "ready",
    version: "0.0.21",
    models: [
      { slug: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", efforts: [] },
      {
        slug: "google/gemini-4-neon",
        isDefault: true,
        efforts: ["low", "medium", "high", "xhigh"],
        defaultEffort: "high",
      },
    ],
  });
  expect(f.actions()).toEqual(["--version", "status --json", "models --json"]);
});

it("isolates instance profiles and uses terminal login without reading account details", () => {
  const homePath = temp.make("scuttle-fx-");
  const runtime = materializeProviderRuntime(
    { kind: "fx", instanceId: "fx-alt", dataDir: homePath, homePath },
    { baseEnv: {} },
  );
  expect(runtime.env.FX_HOME).toBe(homePath);
  expect(getAuthCapabilities("fx").login).toEqual({ kind: "terminal", command: "fx login" });
});

it("distinguishes an absent executable from an unrelated fx or an empty catalog", async () => {
  const f = fixture();
  const missing = await Effect.runPromise(
    adapter.probe(
      {
        ...f.config,
        binaryPath: NodePath.join(f.cwd, "missing"),
      },
      f,
    ),
  );
  expect(deriveAuthStatus(missing, null, null).kind).toBe("not_installed");
  expect(missing.message).toContain("Install fx.sh on macOS or Linux");
  for (const scenario of ["other", "empty"]) {
    const snapshot = await fixture(scenario).probe();
    expect(snapshot.status).toBe("unavailable");
    expect(deriveAuthStatus(snapshot, null, null).kind).toBe("error");
  }
});

it("shows signed out without invoking a login or listing models", async () => {
  const f = fixture("signed-out");
  const snapshot = await f.probe();
  expect(deriveAuthStatus(snapshot, null, null).kind).toBe("signed_out");
  expect(snapshot).toMatchObject({ status: "unauthenticated", version: "0.0.21", models: [] });
  expect(snapshot.message).toContain("fx login");
  expect(f.actions()).toEqual(["--version", "status --json"]);
});

for (const providerSessionId of [undefined, "synthetic"]) {
  it(`surfaces ACP auth errors on ${providerSessionId ? "resume" : "new"} without starting over`, async () => {
    const f = fixture("signed-out");
    const { input } = makeHarnessInput("auto", { ...f, providerSessionId });
    await expect(adapter.runTurn(input)).rejects.toThrow("Sign in to fx.sh");
    expect(f.actions().slice(1)).toEqual([
      "initialize",
      providerSessionId ? "session/resume" : "session/new",
    ]);
  });
}

it("preserves a missing session error without loading or starting another session", async () => {
  const f = fixture("signed-out");
  const { input } = makeHarnessInput("auto", { ...f, providerSessionId: "missing" });
  await expect(adapter.runTurn(input)).rejects.toThrow("Session not found");
  expect(f.actions().slice(1)).toEqual(["initialize", "session/resume"]);
});

for (const [mode, flag] of [
  ["approval-required", "ask"],
  ["auto-accept-edits", "ask"],
  ["auto", "auto"],
  ["full-access", "full-access"],
] as const) {
  it(`uses process-local ${flag} for ${mode} and honors escalated permissions`, async () => {
    const f = fixture("approval");
    const { input, events } = makeHarnessInput(mode, f);
    await adapter.runTurn({
      ...input,
      emit(event) {
        input.emit(event);
        if (event.kind === "approval.requested") event.resolve({ optionId: "deny" });
      },
    });
    expect(f.actions()[0]).toBe(`acp --permission-mode ${flag}`);
    expect(f.actions()).not.toContain("session/set_mode");
    expect(events.some((e) => e.kind === "approval.requested")).toBe(mode !== "full-access");
    expect(f.actions().at(-1)).toBe(mode === "full-access" ? "allow" : "deny");
  });
}

it("streams, selects a model and effort, passes MCP, counts usage and resumes the same session", async () => {
  const f = fixture();
  const { input, events } = makeHarnessInput("auto", {
    ...f,
    model: "google/gemini-4-neon",
    effort: "low",
    externalMcpServers: [
      {
        id: McpServerId.make("sample"),
        name: "sample",
        transport: "stdio",
        command: "bun",
        args: [],
        env: {},
        headers: {},
        enabled: true,
        scope: "global",
        createdAt: "",
        updatedAt: "",
      },
    ],
    mcpServer: {
      url: "http://127.0.0.1:1234/mcp",
      authorizationHeader: "synthetic",
      threadId: "fake",
      offersQuestionTool: false,
    },
  });
  const result = await adapter.runTurn(input);
  expect(result).toMatchObject({
    providerSessionId: "synthetic",
    usage: { inputTokens: 37, contextWindowTokens: 4096 },
    turnTotals: { inputTokens: 32, outputTokens: 5 },
  });
  expect(events.filter((e) => e.kind === "assistant.delta").map((e) => e.text)).toEqual([
    "Synthetic ",
    "reply complete.",
  ]);
  await adapter.runTurn({ ...input, providerSessionId: result.providerSessionId });
  const actions = f.actions();
  expect(
    actions.filter((a) => a.startsWith("session/") && a !== "session/set_config_option"),
  ).toEqual(["session/new", "session/prompt", "session/resume", "session/prompt"]);
  expect(actions.filter((a) => a === "scuttle http")).toHaveLength(2);
  expect(actions.filter((a) => a === "sample absolute")).toHaveLength(2);
  expect(actions).toContain("model=google/gemini-4-neon");
  expect(actions).toContain("effort=low");
});

it("rejects an invalid model before sending a prompt", async () => {
  const f = fixture();
  const { input } = makeHarnessInput("auto", { ...f, model: "missing" });
  await expect(adapter.runTurn(input)).rejects.toThrow('fx.sh rejected model "missing"');
  expect(f.actions().at(-1)).toBe("session/new");
});

it("stops if a selected model does not offer the requested effort", async () => {
  const f = fixture();
  const { input } = makeHarnessInput("auto", {
    ...f,
    model: "google/gemini-4-neon",
    effort: "max",
  });
  await expect(adapter.runTurn(input)).rejects.toThrow("does not offer max effort");
  expect(f.actions()).not.toContain("session/prompt");
});

it("delivers session/cancel before closing the process", async () => {
  const f = fixture("cancel");
  const controller = new AbortController();
  const { input } = makeHarnessInput("auto", {
    ...f,
    signal: controller.signal,
    emit(event) {
      if (event.kind === "assistant.delta") controller.abort();
    },
  });
  expect((await adapter.runTurn(input)).interrupted).toBe(true);
  expect(f.actions().at(-1)).toBe("session/cancel");
});
