import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as Effect from "effect/Effect";
import { cursorAdapter, makeCursorAdapter } from "../../src/providers/cursorAdapter.ts";
import { cursorModels } from "../../src/providers/cursorModels.ts";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const makeFixture = (
  body: string,
  options: {
    env?: Record<string, string>;
    version?: string;
    binaryName?: string;
    request?: typeof fetch;
  } = {},
) => {
  const dir = temp.make("scuttle-cursor-");
  const grokHome = path.join(dir, "grok-home");
  fs.mkdirSync(grokHome, { recursive: true });
  const callsFile = path.join(dir, "calls");
  const script = path.join(dir, "fake-grok.ts");
  const versionOutput = options.version ?? "grok 1.4.2";

  fs.writeFileSync(
    script,
    [
      'import { appendFileSync } from "node:fs";',
      "const args = process.argv.slice(2);",
      'appendFileSync(process.env.CALLS!, JSON.stringify(args) + "\\n");',
      `if (args[0] === "--version") { console.log(${JSON.stringify(versionOutput)}); process.exit(0); }`,
      body,
    ].join("\n"),
  );

  let binaryPath = process.execPath;
  let launchArgs = `"${script}"`;
  if (options.binaryName) {
    if (process.platform === "win32") {
      binaryPath = path.join(dir, `${options.binaryName}.cmd`);
      fs.writeFileSync(binaryPath, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`);
    } else {
      binaryPath = path.join(dir, options.binaryName);
      fs.writeFileSync(binaryPath, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, {
        mode: 0o755,
      });
    }
    launchArgs = "";
  }

  const config = {
    ...fakeProviderConfig("cursor", "cursor", binaryPath),
    launchArgs,
    env: {
      CALLS: callsFile,
      GROK_HOME: grokHome,
      XAI_API_KEY: "",
      ...options.env,
    },
  };
  const adapter = makeCursorAdapter(options.request ?? (fetch as typeof fetch));

  return {
    dir,
    grokHome,
    config,
    adapter,
    calls: (): string[][] =>
      fs.existsSync(callsFile)
        ? fs
            .readFileSync(callsFile, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as string[])
        : [],
    probe: () => Effect.runPromise(adapter.probe(config, { dataDir: dir })),
    turn: (mode: Parameters<typeof makeHarnessInput>[0] = "approval-required") =>
      makeHarnessInput(mode, { config, cwd: dir, dataDir: dir, model: "grok-code-fast-1" }),
  };
};

describe("Grok Build & Cursor CLI", () => {
  it("registers the native cursor adapter and handles disabled and missing binaries", async () => {
    expect(getHarnessAdapter("cursor")).toBe(cursorAdapter);

    const h = makeFixture("");
    const disabled = await Effect.runPromise(
      h.adapter.probe({ ...h.config, enabled: false }, { dataDir: h.dir }),
    );
    expect(disabled.status).toBe("disabled");

    const missing = await Effect.runPromise(
      h.adapter.probe({ ...h.config, binaryPath: path.join(h.dir, "missing-grok") }),
    );
    expect(missing.status).toBe("unavailable");
    expect(missing.resolvedPath).toBeUndefined();
  });

  it("reports unauthenticated when neither XAI_API_KEY nor grok auth.json is present", async () => {
    const h = makeFixture("");
    const snapshot = await h.probe();

    expect(snapshot.status).toBe("unauthenticated");
    expect(snapshot.version).toBe("1.4.2");
    expect(snapshot.message).toContain("grok login");
    expect(h.calls()).toEqual([["--version"]]);
  });

  it("accepts a local grok auth.json token and merges CLI models with fallback defaults", async () => {
    const h = makeFixture(
      'if (args[0] === "models") console.log("• grok-4-preview\\n• grok-code-fast-1");',
    );
    fs.writeFileSync(
      path.join(h.grokHome, "auth.json"),
      JSON.stringify({ access_token: "fixture-oauth-token" }),
    );

    const snapshot = await h.probe();

    expect(snapshot.status).toBe("ready");
    expect(snapshot.models.map((m) => m.slug)).toContain("grok-code-fast-1");
    expect(snapshot.models.map((m) => m.slug)).toContain("grok-4-preview");
    expect(h.calls()).toEqual([["--version"], ["models"]]);
  });

  it("verifies XAI_API_KEY via the xAI models endpoint and surfaces rejected keys", async () => {
    const okFetch = (async () =>
      new Response(
        JSON.stringify({
          data: [{ id: "grok-4-0709", display_name: "Grok 4 (0709)" }],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const okFixture = makeFixture(
      'if (args[0] === "models") console.log(JSON.stringify({ models: ["grok-3-mini"] }));',
      { env: { XAI_API_KEY: "xai-fixture-token-0001" }, request: okFetch },
    );

    const ready = await okFixture.probe();
    expect(ready.status).toBe("ready");
    expect(ready.models.map((m) => m.slug)).toContain("grok-3-mini");
    expect(ready.models).toContainEqual({
      slug: "grok-4-0709",
      name: "Grok 4 (0709)",
      efforts: [],
    });

    const rejectedFetch = (async () =>
      new Response("Unauthorized", { status: 401 })) as unknown as typeof fetch;
    const badFixture = makeFixture('if (args[0] === "models") console.log("[]");', {
      env: { XAI_API_KEY: "xai-rejected-token-0001" },
      request: rejectedFetch,
    });
    const unauth = await badFixture.probe();
    expect(unauth.status).toBe("unauthenticated");
    expect(unauth.message).toContain("xAI rejected the key");
  });

  it("detects legacy cursor-agent binaries and checks auth via `status`", async () => {
    const h = makeFixture(
      [
        'if (args[0] === "status") { console.log("Logged in as user@example.com"); process.exit(0); }',
        'if (args[0] === "models") { console.log("cursor-small"); process.exit(0); }',
      ].join("\n"),
      { binaryName: "cursor-agent", version: "cursor-agent 0.9.1" },
    );

    const snapshot = await h.probe();

    expect(snapshot.status).toBe("ready");
    expect(snapshot.version).toBe("0.9.1");
    expect(snapshot.models.map((m) => m.slug)).toContain("cursor-small");
    expect(h.calls()).toEqual([["--version"], ["status"], ["models"]]);
  });

  it("deduplicates CLI and API model lists while ignoring malformed lines", () => {
    const models = cursorModels(
      "\x1b[32m* grok-beta\x1b[0m\nnot a model!\n- grok-code-fast-1",
      JSON.stringify({
        data: [{ id: "grok-beta" }, { id: "grok-4-fast", displayName: "Grok 4 Fast" }],
      }),
    );
    const slugs = models.map((m) => m.slug);

    expect(slugs.filter((s) => s === "grok-beta")).toHaveLength(1);
    expect(slugs.filter((s) => s === "grok-code-fast-1")).toHaveLength(1);
    expect(models).toContainEqual({ slug: "grok-4-fast", name: "Grok 4 Fast", efforts: [] });
  });

  it("streams reasoning, assistant text, tool activity, session id and usage for Grok Build", async () => {
    const h = makeFixture(
      [
        "const send = (frame: unknown) => console.log(JSON.stringify(frame));",
        'send({ type: "init", session_id: "grok-sess-2" });',
        'send({ type: "thinking", thinking: "Inspecting files" });',
        'send({ type: "tool_call", call_id: "c1", toolName: "bash", rawInput: { command: "ls" } });',
        'send({ type: "tool_result", call_id: "c1", rawOutput: "README.md" });',
        'send({ type: "text_delta", delta: { text: "Hello" } });',
        'send({ type: "assistant_delta", delta: " world" });',
        'send({ type: "result", result: "Hello world", usage: { input_tokens: 12, output_tokens: 5 }, total_cost_usd: 0.04 });',
      ].join("\n"),
    );

    const { input, events } = h.turn("auto");
    const result = await h.adapter.runTurn({ ...input, providerSessionId: "grok-sess-1" });

    expect(h.calls()).toEqual([
      [
        "--no-auto-update",
        "-p",
        "go",
        "--output-format",
        "streaming-json",
        "-m",
        "grok-code-fast-1",
        "-r",
        "grok-sess-1",
        "--always-approve",
      ],
    ]);
    expect(events.map((e) => e.kind)).toEqual([
      "session",
      "thinking.delta",
      "activity.started",
      "activity.output",
      "activity.updated",
      "assistant.delta",
      "assistant.delta",
      "usage",
    ]);
    expect(events).toContainEqual({ kind: "activity.updated", key: "c1", status: "completed" });
    expect(result).toMatchObject({
      providerSessionId: "grok-sess-2",
      finalText: "Hello world",
      usage: { inputTokens: 12, outputTokens: 5 },
      costUsd: 0.04,
    });
  });

  it("passes --single= for dash-prefixed prompts, skips --always-approve in plan mode, and preserves plain output", async () => {
    const h = makeFixture('console.log("plain reply")');
    const { input } = h.turn("full-access");
    const result = await h.adapter.runTurn({
      ...input,
      prompt: "--inspect",
      interactionMode: "plan",
    });

    expect(h.calls()).toEqual([
      [
        "--no-auto-update",
        "--single=--inspect",
        "--output-format",
        "streaming-json",
        "-m",
        "grok-code-fast-1",
      ],
    ]);
    expect(result.finalText).toBe("plain reply");
  });

  it("uses legacy cursor-agent flags and reports failed tool calls and redacted stream errors", async () => {
    const legacy = makeFixture(
      [
        'console.log(JSON.stringify({ type: "tool_call", id: "t1", tool_call: { shellToolCall: { args: { command: "false" }, result: { error: "boom" } } }, status: "failed" }));',
        'console.log(JSON.stringify({ type: "result", result: "done" }));',
      ].join("\n"),
      { binaryName: "cursor-agent", version: "cursor-agent 0.9.1" },
    );

    const { input, events } = legacy.turn("auto");
    const res = await legacy.adapter.runTurn({ ...input, providerSessionId: "prev" });

    expect(legacy.calls()).toEqual([
      ["--version"],
      [
        "-p",
        "--output-format",
        "stream-json",
        "--model",
        "grok-code-fast-1",
        "--resume",
        "prev",
        "--force",
        "--",
        "go",
      ],
    ]);
    expect(events).toContainEqual({ kind: "activity.updated", key: "t1", status: "failed" });
    expect(res.finalText).toBe("done");

    const failing = makeFixture(
      'console.log(JSON.stringify({ type: "error", error: { message: "Bad key xai-secretkey123456" } }))',
    );
    await expect(failing.adapter.runTurn(failing.turn().input)).rejects.toThrow(
      "Bad key [redacted]",
    );
  });

  it("terminates an active turn on abort and keeps the captured session id", async () => {
    const h = makeFixture(
      'console.log(JSON.stringify({ session_id: "grok-active" })); setInterval(() => {}, 1000);',
    );
    const { input } = h.turn();
    const controller = new AbortController();
    const result = await h.adapter.runTurn({
      ...input,
      signal: controller.signal,
      emit(event) {
        if (event.kind === "session") controller.abort();
      },
    });

    expect(result).toEqual({ interrupted: true, providerSessionId: "grok-active" });
  });
});
