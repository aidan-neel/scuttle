import { isRecord, type JsonRecord } from "./json.ts";

export const FAKE_MODELS = [
  { modelId: "fake-fast", name: "Fake Fast" },
  { modelId: "fake-slow", name: "Fake Slow" },
] as const;

export const FAKE_PR_URL = "https://github.com/scuttle-e2e/fixture/pull/42";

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

const runAgent = () => {
  let model: string = FAKE_MODELS[0].modelId;
  let active: ActivePrompt | null = null;
  const permissions = new Map<string, () => void>();

  const requestPermission = (sessionId: string) => {
    const id = `permission-${crypto.randomUUID().slice(0, 8)}`;
    const { promise, resolve } = Promise.withResolvers<void>();
    permissions.set(id, resolve);
    write({
      id,
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall: { toolCallId: id, title: "Run bun test", kind: "execute" },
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
    chunk(sessionId, `fake-acp model=${model} prompt="${lastLine.slice(0, 80)}"\n\n`);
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
    if (text.includes("[links]")) {
      chunk(
        sessionId,
        `See ${FAKE_PR_URL} and issue QA-7 for context. Worker: scuttle-thread://missing-thread.\n`,
      );
    }
    const threadRef = /\[thread:([\w-]+)\]/.exec(text);
    if (threadRef?.[1] !== undefined) {
      chunk(sessionId, `Subagent: scuttle-thread://${threadRef[1]}\n`);
    }
    const slow = /\[slow:(\d+)\]/.exec(text);
    const seconds = slow?.[1] !== undefined ? Number(slow[1]) : 0;
    for (let tick = 0; tick < seconds * 4 && !current.cancelled; tick += 1) {
      await Bun.sleep(250);
      if (!current.cancelled && tick % 4 === 3) chunk(sessionId, `tick ${(tick + 1) / 4} `);
    }
    if (text.includes("[permission]")) await requestPermission(sessionId);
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
        size: 200_000,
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
