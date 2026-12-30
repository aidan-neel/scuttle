import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import { codexAdapter } from "../../src/providers/codexAdapter.ts";
import { fakeProviderConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const readLog = (path: string): string[] =>
  NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8").trim().split("\n") : [];

const turnInput = (dir: string) => ({
  cwd: dir,
  prompt: "hi",
  freshSessionPrompt: "Context. hi",
  model: "default",
  runtimeMode: "full-access" as const,
  interactionMode: "default" as const,
  emit: () => {},
});

// Mirrors Codex 0.180: archived threads refuse to resume until they are unarchived.
const writeFakeCodex = (dir: string, logPath: string, completes: boolean) =>
  writeFakeScript(
    dir,
    "fake-codex",
    `import * as NodeFS from "node:fs";
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\\n");
let archived = true;
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  NodeFS.appendFileSync(${JSON.stringify(logPath)}, msg.method + "\\n");
  if (msg.method === "thread/resume" && archived)
    return send({ id: msg.id, error: { code: -32600, message: "session t-1 is archived." } });
  if (msg.method === "thread/unarchive") archived = false;
  const thread = { thread: { id: "t-1" } };
  const results = { "thread/start": thread, "thread/resume": thread, "turn/start": { turn: { id: "turn-1" } } };
  send({ id: msg.id, result: results[msg.method] ?? {} });
  if (msg.method === "turn/start" && ${completes})
    send({ method: "turn/completed", params: { turn: { id: "turn-1", status: "completed" } } });
});`,
  );

describe("Codex threads", () => {
  it("resumes the archived thread, then archives it after the turn ends", async () => {
    const dir = temp.make("scuttle-codex-hide-");
    const logPath = NodePath.join(dir, "calls.log");
    const result = await codexAdapter.runTurn({
      ...turnInput(dir),
      config: fakeProviderConfig("codex", "codex", writeFakeCodex(dir, logPath, true)),
      providerSessionId: "t-1",
      signal: new AbortController().signal,
    });

    expect(result.providerSessionId).toBe("t-1");
    expect(readLog(logPath)).toEqual([
      "initialize",
      "thread/resume",
      "thread/unarchive",
      "thread/resume",
      "turn/start",
      "thread/archive",
    ]);
  });

  it("archives the thread of a stopped turn too", async () => {
    const dir = temp.make("scuttle-codex-hide-");
    const logPath = NodePath.join(dir, "calls.log");
    const controller = new AbortController();
    const turn = codexAdapter.runTurn({
      ...turnInput(dir),
      config: fakeProviderConfig("codex", "codex", writeFakeCodex(dir, logPath, false)),
      signal: controller.signal,
    });
    while (!readLog(logPath).includes("turn/start")) await Bun.sleep(10);
    await Bun.sleep(50);
    controller.abort();

    expect(await turn).toMatchObject({ interrupted: true });
    expect(readLog(logPath).slice(-2)).toEqual(["turn/interrupt", "thread/archive"]);
  });
});

describe("OpenCode sessions", () => {
  it("archives a session once, through the CLI", async () => {
    const dir = temp.make("scuttle-opencode-hide-");
    const logPath = NodePath.join(dir, "api.log");
    const binaryPath = writeFakeScript(
      dir,
      "fake-opencode",
      `import * as NodeFS from "node:fs";
if (process.argv[2] === "api") {
  NodeFS.appendFileSync(${JSON.stringify(logPath)}, process.argv.slice(2).join(" ") + "\\n");
  process.exit(0);
}
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  const result = msg.method.startsWith("session/") ? { sessionId: "ses_hide", stopReason: "end_turn" } : {};
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
});`,
    );
    const run = (providerSessionId?: string) =>
      createAcpAdapter("opencode").runTurn({
        ...turnInput(dir),
        config: fakeProviderConfig("opencode", "opencode", binaryPath),
        providerSessionId,
        signal: new AbortController().signal,
      });
    await run();
    await run("ses_hide");

    expect(readLog(logPath)).toEqual([
      'api --standalone PATCH /api/session/ses_hide --data {"archived":true}',
    ]);
  });
});
