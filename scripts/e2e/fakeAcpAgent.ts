import { fakeReview } from "./fakeReviewer.ts";
import { isRecord, type JsonRecord } from "./json.ts";

const FAKE_MODELS = [
  { modelId: "fake-fast", name: "Fake Fast" },
  { modelId: "fake-slow", name: "Fake Slow" },
] as const;

const FAKE_PR_URL = "https://github.com/scuttle-e2e/fixture/pull/42";

interface ActivePrompt {
  readonly id: number | string;
  cancelled: boolean;
}

const write = (payload: JsonRecord) => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...payload })}\n`);
};

const update = (sessionId: string, body: JsonRecord) =>
  write({ method: "session/update", params: { sessionId, update: body } });

const chunk = (sessionId: string, text: string) =>
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

const promptText = (params: JsonRecord): string => {
  const blocks = Array.isArray(params.prompt) ? params.prompt : [];
  return blocks
    .map((block) => (isRecord(block) && typeof block.text === "string" ? block.text : ""))
    .join("\n");
};

const strings = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];

const callScuttleTool = async (
  server: JsonRecord,
  name: string,
  args: JsonRecord,
): Promise<JsonRecord> => {
  const env = Object.fromEntries(
    (Array.isArray(server.env) ? server.env : [])
      .filter(isRecord)
      .map((entry) => [String(entry.name), String(entry.value)]),
  );
  const bridge = Bun.spawn([String(server.command), ...strings(server.args)], {
    env: { ...process.env, ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  void bridge.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })}\n`,
  );
  void bridge.stdin.end();
  const response: unknown = JSON.parse(await new Response(bridge.stdout).text());
  const result = isRecord(response) && isRecord(response.result) ? response.result : {};
  if (result.isError !== false) throw new Error(JSON.stringify(response));
  return isRecord(result.structuredContent) ? result.structuredContent : {};
};

const IMAGE_DIRECTIVE = /\[(image|send|send-inline):([^\]|]+)\|([^\]]*)\]/g;

const MCP_DIRECTIVE = /\[mcp:(scuttle_\w+)\|([A-Za-z0-9+/=]+)\]/g;

const PASTE_DIRECTIVE = /\[paste:([^\]]+)\]/;
const STREAM_DIRECTIVE = /\[stream:([^\]]+)\]/;
/** Asks for permission. `[permission:cat README.md]` names what it asks to run. */
const PERMISSION_DIRECTIVE = /\[permission(?::([^\]]+))?\]/;
const STREAM_PAUSE = "⏸";

/** The silent turn a bot runs before it compacts, slowed so a scenario can watch the compaction. */
const MEMORY_FLUSH = "<scuttle_memory_flush>";
const MEMORY_FLUSH_SECONDS = 3;

const SHELL_DIRECTIVE = /\[shell(note)?:(\d+)\]/;

/** A shell call that prints one line every half second, sent as ACP tool content. */
const runShell = async (
  sessionId: string,
  seconds: number,
  described: boolean,
  current: ActivePrompt,
) => {
  const toolCallId = `shell-${crypto.randomUUID().slice(0, 8)}`;
  const description = described ? { description: "Check the bench rerun" } : {};
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId,
    title: "bun test",
    kind: "execute",
    status: "in_progress",
    rawInput: { command: "bun test --filter recoder", ...description },
  });
  const lines: Array<string> = [];
  for (let tick = 1; tick <= seconds * 2 && !current.cancelled; tick += 1) {
    await Bun.sleep(500);
    lines.push(`✓ recoder case ${tick} passed  ${(tick * 0.37).toFixed(2)}s`);
    update(sessionId, {
      sessionUpdate: "tool_call_update",
      toolCallId,
      status: "in_progress",
      content: [{ type: "content", content: { type: "text", text: lines.join("\n") } }],
    });
  }
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
};

const streamFile = async (sessionId: string, path: string, current: ActivePrompt) => {
  for (const character of await Bun.file(path).text()) {
    if (current.cancelled) return;
    if (character === STREAM_PAUSE) await Bun.sleep(1_000);
    else {
      chunk(sessionId, character);
      await Bun.sleep(25);
    }
  }
};

const mcpDirectiveText = async (
  scuttleServer: JsonRecord | null,
  name: string,
  encodedArgs: string,
): Promise<string> => {
  if (scuttleServer === null) return "No Scuttle MCP server was offered.\n\n";
  try {
    const args: unknown = JSON.parse(Buffer.from(encodedArgs, "base64").toString());
    const result = await callScuttleTool(scuttleServer, name, isRecord(args) ? args : {});
    return `${name} returned ${JSON.stringify(result)}\n\n`;
  } catch (error) {
    return `${name} failed: ${String(error)}\n\n`;
  }
};

const imageDirectiveText = async (
  scuttleServer: JsonRecord | null,
  kind: string | undefined,
  path: string,
  caption: string,
): Promise<string> => {
  if (kind === "image") return `![${caption}](${path})\n\n`;
  if (scuttleServer === null) return "No Scuttle MCP server was offered.\n\n";
  try {
    const sent = await callScuttleTool(scuttleServer, "scuttle_send_image", { path, caption });
    return kind === "send-inline" ? `${String(sent.markdown)}\n\n` : "";
  } catch (error) {
    return `scuttle_send_image failed: ${String(error)}\n\n`;
  }
};

const runAgent = () => {
  let scuttleServer: JsonRecord | null = null;
  let model: string = FAKE_MODELS[0].modelId;
  let active: ActivePrompt | null = null;
  const permissions = new Map<string, () => void>();

  const requestPermission = (sessionId: string, title: string) => {
    const id = `permission-${crypto.randomUUID().slice(0, 8)}`;
    const { promise, resolve } = Promise.withResolvers<void>();
    permissions.set(id, resolve);
    write({
      id,
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall: { toolCallId: id, title, kind: "execute" },
        options: [
          { optionId: "allow", name: "Allow once", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      },
    });
    return promise;
  };

  const runPrompt = async (id: number | string, params: JsonRecord) => {
    if (active !== null) active.cancelled = true;
    const current: ActivePrompt = { id, cancelled: false };
    active = current;
    const sessionId = typeof params.sessionId === "string" ? params.sessionId : "fake";
    const text = promptText(params);
    const lastLine = text.trim().split("\n").at(-1) ?? "";
    const review = fakeReview(text);
    if (review !== null) {
      active = null;
      chunk(sessionId, review);
      write({ id, result: { stopReason: "end_turn" } });
      return;
    }
    if (!text.includes("[silent]")) {
      chunk(sessionId, `fake-acp model=${model} prompt="${lastLine.slice(0, 80)}"\n\n`);
      // A captain's private notes stay private on wake-up, even after the last worker finishes.
      if (
        scuttleServer &&
        text.includes("</scuttle_captain_reminder>\n\nScuttle woke you: every worker")
      ) {
        await callScuttleTool(scuttleServer, "scuttle_send_to_user", {
          message: "The crew finished the work.",
        });
      }
    }
    if (text.includes("[tool]")) {
      const toolCallId = `tool-${crypto.randomUUID().slice(0, 8)}`;
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId,
        title: "Read README.md",
        kind: "read",
      });
      await Bun.sleep(100);
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
    }
    const shell = SHELL_DIRECTIVE.exec(text);
    if (shell?.[2] !== undefined)
      await runShell(sessionId, Number(shell[2]), shell[1] === "note", current);
    if (text.includes("[links]")) {
      chunk(
        sessionId,
        `See ${FAKE_PR_URL} and issue QA-7 for context. Worker: scuttle-thread://missing-thread.\n`,
      );
    }
    for (const [, kind, path, caption] of text.matchAll(IMAGE_DIRECTIVE)) {
      const reply = await imageDirectiveText(scuttleServer, kind, path ?? "", caption ?? "");
      if (reply.length > 0) chunk(sessionId, reply);
    }
    for (const [, name, args] of text.matchAll(MCP_DIRECTIVE)) {
      chunk(sessionId, await mcpDirectiveText(scuttleServer, name ?? "", args ?? ""));
    }
    const threadRef = /\[thread:([\w-]+)\]/.exec(text);
    if (threadRef?.[1] !== undefined) {
      chunk(sessionId, `Subagent: scuttle-thread://${threadRef[1]}\n`);
    }
    const pasted = PASTE_DIRECTIVE.exec(text);
    if (pasted?.[1] !== undefined) chunk(sessionId, await Bun.file(pasted[1]).text());
    const streamed = STREAM_DIRECTIVE.exec(text);
    if (streamed?.[1] !== undefined) await streamFile(sessionId, streamed[1], current);
    const slow = /\[slow:(\d+)\]/.exec(text);
    const pausedFor = slow?.[1] !== undefined ? Number(slow[1]) : 0;
    const seconds = text.includes(MEMORY_FLUSH) ? MEMORY_FLUSH_SECONDS : pausedFor;
    for (let tick = 0; tick < seconds * 4 && !current.cancelled; tick += 1) {
      await Bun.sleep(250);
      if (!current.cancelled && tick % 4 === 3) chunk(sessionId, `tick ${(tick + 1) / 4} `);
    }
    const permission = PERMISSION_DIRECTIVE.exec(text);
    if (permission !== null) await requestPermission(sessionId, permission[1] ?? "Run bun test");
    if (active === current) active = null;
    if (text.includes("[fail]")) {
      write({ id, error: { code: -32000, message: "Fake provider failure" } });
      return;
    }
    write({
      id,
      result: {
        stopReason: current.cancelled ? "cancelled" : "end_turn",
        usage: { inputTokens: 42_000, outputTokens: 600 },
        size: model.endsWith("-1m") ? 1_000_000 : 200_000,
      },
    });
  };

  const handle = (message: JsonRecord) => {
    const method = typeof message.method === "string" ? message.method : "";
    const id = typeof message.id === "number" || typeof message.id === "string" ? message.id : null;
    const params = isRecord(message.params) ? message.params : {};
    if (method === "session/cancel") {
      if (active !== null) active.cancelled = true;
      return;
    }
    if (id === null) return;
    if (method === "") {
      const resolve = permissions.get(String(id));
      permissions.delete(String(id));
      resolve?.();
      return;
    }
    if (Array.isArray(params.mcpServers)) {
      scuttleServer =
        params.mcpServers.filter(isRecord).find((server) => server.name === "scuttle") ?? null;
    }
    switch (method) {
      case "initialize":
        return write({
          id,
          result: {
            protocolVersion: 1,
            agentCapabilities: { loadSession: false, promptCapabilities: { image: false } },
            authMethods: [],
          },
        });
      case "session/new":
        return write({
          id,
          result: {
            sessionId: `fake-${crypto.randomUUID().slice(0, 8)}`,
            models: { availableModels: FAKE_MODELS, currentModelId: model },
          },
        });
      case "session/resume":
      case "session/load":
        return write({
          id,
          result: { models: { availableModels: FAKE_MODELS, currentModelId: model } },
        });
      case "session/set_model":
        if (typeof params.modelId === "string") model = params.modelId;
        return write({ id, result: {} });
      case "session/set_config_option":
        if (params.configId === "model" && typeof params.value === "string") model = params.value;
        return write({ id, result: {} });
      case "session/prompt":
        void runPrompt(id, params);
        return;
      default:
        return write({ id, error: { code: -32601, message: `Unsupported method ${method}` } });
    }
  };

  let buffer = "";
  const decoder = new TextDecoder();
  void (async () => {
    for await (const bytes of Bun.stdin.stream()) {
      buffer += decoder.decode(bytes, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line.length > 0) {
          try {
            const parsed: unknown = JSON.parse(line);
            if (isRecord(parsed)) handle(parsed);
          } catch {}
        }
        newline = buffer.indexOf("\n");
      }
    }
    process.exit(0);
  })();
};

if (import.meta.main) {
  if (process.argv.includes("--version")) {
    process.stdout.write("scuttle-e2e-fake-acp 0.1.0\n");
    process.exit(0);
  }
  runAgent();
}
