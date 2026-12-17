import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as Effect from "effect/Effect";
import { devinAdapter } from "../../src/providers/devinAdapter.ts";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const fixture = (body: string, env: Record<string, string> = {}) => {
  const dir = temp.make("scuttle-devin-");
  const file = path.join(dir, "args");
  const script = path.join(dir, "fake devin.ts");
  fs.writeFileSync(
    script,
    [
      'import { appendFileSync } from "node:fs";',
      "const args = process.argv.slice(2);",
      'appendFileSync(process.env.CALLS, JSON.stringify(args) + "\\n");',
      'if (args[0] === "--version") { console.log("devin 3000.17.20 (abc)"); process.exit(0); }',
      body,
    ].join("\n"),
  );
  const config = {
    ...fakeProviderConfig("devin", "devin", process.execPath),
    launchArgs: '"' + script + '"',
    env: { CALLS: file, DEVIN_API_KEY: "", WINDSURF_API_KEY: "", ...env },
  };

  return {
    dir,
    config,
    calls: () =>
      fs
        .readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    probe: () => Effect.runPromise(devinAdapter.probe(config, { dataDir: dir })),
    turn: (mode: Parameters<typeof makeHarnessInput>[0] = "approval-required") =>
      makeHarnessInput(mode, { config, cwd: dir, dataDir: dir, model: "swe" }),
  };
};

describe("Devin CLI", () => {
  it("registers a native adapter and discovers the account's default model", async () => {
    expect(getHarnessAdapter("devin")).toBe(devinAdapter);
    const h = fixture(
      'console.log(args[0] === "auth" ? "Logged in as user@example.com" : JSON.stringify({models:["swe",{id:"custom", display_name:"Custom",is_default:true}]}))',
    );
    const snapshot = await h.probe();

    expect(h.calls()).toEqual([
      ["--version"],
      ["auth", "status"],
      ["models", "list", "--format", "json"],
    ]);
    expect(snapshot.status).toBe("ready");
    expect(snapshot.version).toBe("3000.17.20");
    expect(snapshot.models).toEqual([
      { slug: "swe", name: "SWE", isDefault: false, efforts: [] },
      { slug: "custom", name: "Custom", isDefault: true, efforts: [] },
    ]);
  });

  it("distinguishes missing binaries from a signed-out CLI even on exit zero", async () => {
    const h = fixture('console.log("Not logged in. Run devin auth login.")');
    const missing = await Effect.runPromise(
      devinAdapter.probe({ ...h.config, binaryPath: path.join(h.dir, "missing") }),
    );
    expect(missing.status).toBe("unavailable");
    expect(missing.resolvedPath).toBeUndefined();
    expect((await h.probe()).status).toBe("unauthenticated");
    expect(h.calls()).toHaveLength(2);
  });

  it.each(["DEVIN_API_KEY", "WINDSURF_API_KEY"])(
    "uses %s without requiring an interactive account",
    async (key) => {
      const h = fixture(
        'if (args[0] === "auth") process.exit(1); console.log(JSON.stringify(["sonnet"]))',
        { [key]: "fixture" },
      );
      expect((await h.probe()).models.map((m) => m.slug)).toEqual(["sonnet"]);
    },
  );

  it.each(["[]", "invalid", "unavailable"])(
    "keeps the fallback aliases when model discovery returns %s",
    async (response) => {
      const h = fixture(
        'if(args[0] === "models" && process.env.REPLY === "unavailable") process.exit(1); console.log(args[0] === "auth" ? "Authenticated" : process.env.REPLY)',
        { REPLY: response },
      );
      const snapshot = await h.probe();

      expect(snapshot.status).toBe("ready");
      expect(snapshot.models[0]?.slug).toBe("swe");
      expect(snapshot.models.map((m) => m.slug)).toContain("swe-1-6-fast");
    },
  );

  it("streams reasoning, deltas, tool activity and usage without repeating the final message", async () => {
    const h = fixture(
      [
        "const send = frame => console.log(JSON.stringify(frame));",
        'send({type:"init",session_id:"new"});',
        'send({type:"reasoning",text:"Thinking"});',
        'send({type:"tool_use",id:"t1",name:"Bash",input:{command:"pwd"}});',
        'send({type:"tool_result",tool_use_id:"t1",content:process.cwd()});',
        'send({type:"assistant_delta",delta:"Hello"});',
        'send({type:"stream_event",event:{type:"content_block_delta",delta:{type:"text_delta",text:" world"}}});',
        'send({type:"assistant",message:{content:[{type:"text",text:"Hello world"}]}});',
        'process.stdout.write(JSON.stringify({type:"result",result:"Hello world",usage:{input_tokens:10,output_tokens:4},total_cost_usd:0.12}));',
      ].join("\n"),
    );
    const { input, events } = h.turn("auto-accept-edits");
    const result = await devinAdapter.runTurn({ ...input, providerSessionId: "old" });

    expect(h.calls()).toEqual([
      [
        "-p",
        "go",
        "--json",
        "--respect-workspace-trust",
        "false",
        "--model",
        "swe",
        "--permission-mode",
        "accept-edits",
        "--resume",
        "old",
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
    expect(events).toContainEqual({ kind: "activity.updated", key: "t1", status: "completed" });
    expect(events).toContainEqual({
      kind: "activity.output",
      key: "t1",
      mode: "replace",
      text: h.dir,
    });
    expect(result).toMatchObject({
      providerSessionId: "new",
      finalText: "Hello world",
      usage: { inputTokens: 10, outputTokens: 4 },
      costUsd: 0.12,
    });
  });

  it.each([
    ["auto", "default", "dangerous"],
    ["full-access", "default", "dangerous"],
    ["full-access", "plan", "normal"],
    ["approval-required", "default", "normal"],
  ] as const)(
    "maps %s in %s mode to %s and preserves plain output",
    async (mode, interactionMode, permission) => {
      const h = fixture('console.log("one\\n  two")');
      const { input } = h.turn(mode);
      const result = await devinAdapter.runTurn({ ...input, interactionMode });

      expect(h.calls()[0].at(-1)).toBe(permission);
      expect(result.finalText).toBe("one\n  two");
    },
  );

  it("retries only an unsupported JSON flag and preserves JSON in plain replies", async () => {
    const h = fixture(
      "if (args.includes('--json')) {console.error(\"error: unexpected argument '--json' found\"); process.exit(2);} console.log('{}')",
    );
    const result = await devinAdapter.runTurn(h.turn().input);

    expect(result.finalText).toBe("{}");
    expect(h.calls()).toHaveLength(2);
  });

  it("rejects a streamed auth failure without retrying or exposing a token", async () => {
    const h = fixture(
      'console.log(JSON.stringify({type:"error", error:{message:"Invalid token cog_example_token"}}))',
    );
    await expect(devinAdapter.runTurn(h.turn().input)).rejects.toThrow("Invalid token [redacted]");
    expect(h.calls()).toHaveLength(1);
  });

  it("terminates an active process on abort and retains the captured session", async () => {
    const h = fixture(
      'console.log(JSON.stringify({sessionId:"active"})); setInterval(()=>{},1000)',
    );
    const { input } = h.turn();
    const controller = new AbortController();
    const result = await devinAdapter.runTurn({
      ...input,
      signal: controller.signal,
      emit(event) {
        if (event.kind === "session") controller.abort();
      },
    });

    expect(result).toEqual({ interrupted: true, providerSessionId: "active" });
  });
});
