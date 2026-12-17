import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { vibeAdapter } from "../../src/providers/vibeAdapter.ts";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { makeFakeVibe } from "../support/fakeVibe.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
const KEY = "a".repeat(32);

const withFetch = async <T>(
  respond: (input: string | URL | Request, init?: RequestInit) => Response,
  run: () => Promise<T>,
  calls: Array<{ readonly url: string; readonly init?: RequestInit }> = [],
) => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), ...(init ? { init } : {}) });
    return respond(input, init);
  }) as unknown as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
};

const modelsResponse = (data: ReadonlyArray<unknown>) =>
  new Response(JSON.stringify({ data }), { status: 200 });

describe("Mistral Vibe CLI", () => {
  it("registers a native adapter, discovers models live, and keeps the fallback catalog", async () => {
    expect(getHarnessAdapter("mistral-vibe")).toBe(vibeAdapter);
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: "process.stdout.write('');",
      env: { MISTRAL_API_KEY: KEY },
    });
    const fetches: Array<{ readonly url: string; readonly init?: RequestInit }> = [];
    const snapshot = await withFetch(
      () =>
        modelsResponse([
          { id: "devstral-2512", name: "Devstral 2" },
          { id: "codestral-latest", name: "Codestral", capabilities: { completion_chat: true } },
          { id: "mistral-embed", capabilities: { completion_chat: false } },
        ]),
      () => h.probe(),
      fetches,
    );

    expect(h.calls()).toEqual([["--version"]]);
    expect(snapshot.status).toBe("ready");
    expect(snapshot.version).toBe("3.0.3");
    expect(snapshot.models.map((model) => model.slug)).toEqual([
      "devstral-2512",
      "labs-devstral-small-2512",
      "mistral-large-latest",
      "codestral-latest",
    ]);
    expect(snapshot.models[0]).toMatchObject({ name: "Devstral 2", isDefault: true });
    expect(fetches).toHaveLength(1);
    expect(fetches[0]?.url).toBe("https://api.mistral.ai/v1/models");
    expect(fetches[0]?.init?.headers).toEqual({
      Authorization: `Bearer ${KEY}`,
      Accept: "application/json",
    });
  });

  it("distinguishes a missing binary from a signed-out CLI", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: "process.stdout.write('');",
    });
    const missing = await h.probe({ binaryPath: NodePath.join(h.dir, "missing") });

    expect(missing.status).toBe("unavailable");
    expect(missing.resolvedPath).toBeUndefined();
    const signedOut = await h.probe();
    expect(signedOut.status).toBe("unauthenticated");
    expect(signedOut.message).toContain("vibe --setup");
    expect(h.calls()).toEqual([["--version"]]);
  });

  it("falls back to --help when --version is unsupported", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      version: false,
      body: [
        'if (args[0] === "--version") { console.error("unknown option"); process.exit(1); }',
        'if (args[0] === "--help") { console.log("vibe 2.9.6"); process.exit(0); }',
        "process.exit(1);",
      ].join("\n"),
    });
    NodeFS.mkdirSync(h.vibeHome, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(h.vibeHome, "config.toml"),
      'active_model = "devstral-2512"\n',
    );
    const snapshot = await h.probe();

    expect(snapshot.status).toBe("ready");
    expect(snapshot.version).toBe("2.9.6");
    expect(h.calls()).toEqual([["--version"], ["--help"]]);
  });

  it("reads MISTRAL_API_KEY from the Vibe .env file and uses it for discovery", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: "process.stdout.write('');",
    });
    NodeFS.mkdirSync(h.vibeHome, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(h.vibeHome, ".env"), `MISTRAL_API_KEY="${KEY}"\n`);
    const fetches: Array<{ readonly url: string; readonly init?: RequestInit }> = [];
    const snapshot = await withFetch(
      () => modelsResponse([{ id: "custom-model", name: "Custom Model" }]),
      () => h.probe(),
      fetches,
    );

    expect(snapshot.status).toBe("ready");
    expect(snapshot.models.some((model) => model.slug === "custom-model")).toBe(true);
    expect(fetches[0]?.init?.headers).toEqual({
      Authorization: `Bearer ${KEY}`,
      Accept: "application/json",
    });
  });

  it("treats a configured Vibe config.toml as signed in and keeps fallback models offline", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: "process.stdout.write('');",
    });
    NodeFS.mkdirSync(h.vibeHome, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(h.vibeHome, "config.toml"),
      [
        'active_model = "devstral-2512"',
        "[[models]]",
        'name = "devstral-2512"',
        'provider = "mistral"',
      ].join("\n"),
    );
    const snapshot = await withFetch(
      () => new Response("offline", { status: 500 }),
      () => h.probe(),
    );

    expect(snapshot.status).toBe("ready");
    expect(snapshot.models.map((model) => model.slug)).toEqual([
      "devstral-2512",
      "labs-devstral-small-2512",
      "mistral-large-latest",
    ]);
  });

  it("keeps the fallback catalog when live discovery fails", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: "process.stdout.write('');",
      env: { MISTRAL_API_KEY: KEY },
    });
    const snapshot = await withFetch(
      () => new Response("unavailable", { status: 503 }),
      () => h.probe(),
    );

    expect(snapshot.status).toBe("ready");
    expect(snapshot.models.map((model) => model.slug)).toEqual([
      "devstral-2512",
      "labs-devstral-small-2512",
      "mistral-large-latest",
    ]);
  });

  it("streams reasoning, tool activity, deltas, usage, and resumes a session", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: [
        "const send = frame => console.log(JSON.stringify(frame));",
        'send({session_id:"sess-new"});',
        'send({type:"reasoning",text:"Thinking"});',
        'send({type:"effect",id:"t1",detail:{toolName:"bash",input:{command:"pwd"}},state:{status:"completed",outputText:"/work"}});',
        'send({type:"message",role:"assistant",content:[{type:"text",text:"Hello"}]});',
        'send({type:"assistant_delta",delta:" world"});',
        'send({type:"result",result:"Hello world"});',
        "send({usage:{prompt_tokens:10,completion_tokens:4},total_cost_usd:0.05});",
      ].join("\n"),
    });
    const { input, events } = h.turn("auto");
    const result = await vibeAdapter.runTurn({ ...input, providerSessionId: "old" });

    expect(h.calls()).toEqual([
      [
        "-p",
        "go",
        "--output",
        "streaming",
        "--model",
        "devstral-2512",
        "--auto-approve",
        "--resume",
        "old",
      ],
    ]);
    expect(events.map((event) => event.kind)).toEqual([
      "session",
      "thinking.delta",
      "activity.started",
      "activity.output",
      "activity.updated",
      "assistant.delta",
      "assistant.delta",
      "usage",
    ]);
    expect(events).toContainEqual({
      kind: "activity.output",
      key: "t1",
      mode: "replace",
      text: "/work",
    });
    expect(events).toContainEqual({ kind: "activity.updated", key: "t1", status: "completed" });
    expect(result).toMatchObject({
      providerSessionId: "sess-new",
      finalText: "Hello world",
      usage: { inputTokens: 10, outputTokens: 4 },
      costUsd: 0.05,
    });
  });

  it("maps approval policies and streams generic tool call/result frames", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: [
        "const send = frame => console.log(JSON.stringify(frame));",
        'send({type:"tool_call",id:"c1",name:"Read",input:{file_path:"/repo/a.ts"}});',
        'send({type:"tool_result",tool_call_id:"c1",content:"file body"});',
        'send({type:"assistant_delta",text:"Done"});',
        'send({type:"stream_event",event:{type:"content_block_delta",delta:{type:"text_delta",text:"!"}}});',
      ].join("\n"),
    });
    const { input, events } = h.turn("approval-required");
    const result = await vibeAdapter.runTurn(input);

    expect(h.calls()[0]).toEqual(["-p", "go", "--output", "streaming", "--model", "devstral-2512"]);
    expect(events.map((event) => event.kind)).toEqual([
      "activity.started",
      "activity.output",
      "activity.updated",
      "assistant.delta",
      "assistant.delta",
    ]);
    expect(result.finalText).toBe("Done!");
  });

  it.each([
    ["approval-required", "default", false],
    ["auto-accept-edits", "default", false],
    ["auto", "default", true],
    ["full-access", "default", true],
    ["full-access", "plan", false],
  ] as const)("passes --auto-approve=%s for %s in %s mode", async (mode, interactionMode, auto) => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: 'console.log(JSON.stringify({role:"assistant",content:"ok"}));',
    });
    const { input } = h.turn(mode);
    const result = await vibeAdapter.runTurn({ ...input, interactionMode });

    expect(h.calls()[0]?.includes("--auto-approve")).toBe(auto);
    expect(result.finalText).toBe("ok");
  });

  it("falls back to plain-text streaming for non-JSON lines", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: 'console.log("one\\n  two");',
    });
    const result = await vibeAdapter.runTurn(h.turn().input);

    expect(result.finalText).toBe("one\n  two");
  });

  it("rejects a streamed error and redacts the API key", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: `console.log(JSON.stringify({type:"error",error:{message:"Invalid key ${KEY}"}}));`,
    });

    await expect(vibeAdapter.runTurn(h.turn().input)).rejects.toThrow("Invalid key [redacted]");
  });

  it("terminates an active process on abort and retains the captured session", async () => {
    const h = makeFakeVibe({
      dir: temp.make("scuttle-vibe-"),
      body: 'console.log(JSON.stringify({session_id:"active"})); setInterval(()=>{},1000);',
    });
    const { input } = h.turn();
    const controller = new AbortController();
    const result = await vibeAdapter.runTurn({
      ...input,
      signal: controller.signal,
      emit(event) {
        if (event.kind === "session") controller.abort();
      },
    });

    expect(result).toEqual({ interrupted: true, providerSessionId: "active" });
  });
});
