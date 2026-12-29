import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as Effect from "effect/Effect";
import { cursorAdapter } from "../../src/providers/cursorAdapter.ts";
import { cursorModels } from "../../src/providers/cursorModels.ts";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const makeFixture = (body: string) => {
  const dir = temp.make("scuttle-cursor-");
  const callsFile = path.join(dir, "calls");
  const script = path.join(dir, "fake-cursor.ts");

  fs.writeFileSync(
    script,
    [
      'import { appendFileSync } from "node:fs";',
      "const args = process.argv.slice(2);",
      'appendFileSync(process.env.CALLS!, JSON.stringify(args) + "\\n");',
      'if (args[0] === "--version") { console.log("cursor-agent 0.9.1"); process.exit(0); }',
      body,
    ].join("\n"),
  );

  const windows = process.platform === "win32";
  const binaryPath = path.join(dir, windows ? "cursor-agent.cmd" : "cursor-agent");
  const launcher = windows
    ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`;
  fs.writeFileSync(binaryPath, launcher, { mode: 0o755 });

  const config = {
    ...fakeProviderConfig("cursor", "cursor", binaryPath),
    env: { CALLS: callsFile },
  };
  const adapter = cursorAdapter;

  return {
    dir,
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
      makeHarnessInput(mode, { config, cwd: dir, dataDir: dir, model: "cursor-small" }),
  };
};

describe("Cursor CLI behind the Grok Build provider", () => {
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

  it("detects legacy cursor-agent binaries and checks auth via `status`", async () => {
    const h = makeFixture(
      [
        'if (args[0] === "status") { console.log("Logged in as user@example.com"); process.exit(0); }',
        'if (args[0] === "models") { console.log("cursor-small"); process.exit(0); }',
      ].join("\n"),
    );

    const snapshot = await h.probe();

    expect(snapshot.status).toBe("ready");
    expect(snapshot.version).toBe("0.9.1");
    expect(snapshot.models.map((m) => m.slug)).toContain("cursor-small");
    expect(h.calls()).toEqual([["--version"], ["status"], ["models"]]);
  });

  it("deduplicates CLI models while ignoring malformed lines", () => {
    const models = cursorModels(
      "\x1b[32m* grok-beta\x1b[0m\nnot a model!\n- grok-4.6\n- grok-beta",
    );
    const slugs = models.map((m) => m.slug);

    expect(slugs.filter((s) => s === "grok-beta")).toHaveLength(1);
    expect(slugs.filter((s) => s === "grok-4.6")).toHaveLength(1);
    expect(models).toContainEqual({ slug: "grok-beta", name: "grok-beta", efforts: [] });
  });

  it("streams reasoning, assistant text, tool activity, session id and usage", async () => {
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
      ["--version"],
      [
        "-p",
        "--output-format",
        "stream-json",
        "--model",
        "cursor-small",
        "--resume",
        "grok-sess-1",
        "--force",
        "--",
        "go",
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

  it("keeps dash-prefixed prompts out of the flags, skips --force in plan mode, and preserves plain output", async () => {
    const h = makeFixture('console.log("plain reply")');
    const { input } = h.turn("full-access");
    const result = await h.adapter.runTurn({
      ...input,
      prompt: "--inspect",
      interactionMode: "plan",
    });

    expect(h.calls()).toEqual([
      ["--version"],
      ["-p", "--output-format", "stream-json", "--model", "cursor-small", "--", "--inspect"],
    ]);
    expect(result.finalText).toBe("plain reply");
  });

  it("reports failed tool calls and redacted stream errors", async () => {
    const legacy = makeFixture(
      [
        'console.log(JSON.stringify({ type: "tool_call", id: "t1", tool_call: { shellToolCall: { args: { command: "false" }, result: { error: "boom" } } }, status: "failed" }));',
        'console.log(JSON.stringify({ type: "result", result: "done" }));',
      ].join("\n"),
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
        "cursor-small",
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
