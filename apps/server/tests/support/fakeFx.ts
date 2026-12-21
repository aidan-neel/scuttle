import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fakeProviderConfig, writeFakeScript } from "./fakeProvider.ts";

export const writeFakeFx = (cwd: string, scenario = "ready") => {
  const log = NodePath.join(cwd, "fx-actions.txt");
  const binary = writeFakeScript(
    cwd,
    "synthetic-fx",
    `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { isAbsolute } from "node:path";
const scenario = ${JSON.stringify(scenario)};
const record = (value) => appendFileSync(${JSON.stringify(log)}, value + "\\n");
const args = process.argv.slice(2);
record(args.join(" "));
const print = (value) => console.log(JSON.stringify(value));
const authHelp = "fx needs access to Vercel AI Gateway. Run fx login to sign in, fx login vercel --api-key to use an API key, or set AI_GATEWAY_API_KEY.";
const models = scenario === "empty" ? [] : [
  { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", efforts: [], fast: false, ultrafast: false },
  { id: "google/gemini-4-neon", name: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"], fast: true, ultrafast: false },
];
if (args[0] === "--version") {
  console.log("0.0.21");
} else if (args.join(" ") === "status --json") {
  print(scenario === "other" ? {} : {
    kind: "status", model: "google/gemini-4-neon", permission_mode: "auto",
    ...(scenario === "signed-out"
      ? { auth: "missing", auth_refreshable: false, auth_help: authHelp, model_origin: "default", effort: "auto" }
      : { auth: "configured provider", effort: "high" }),
  });
} else if (args.join(" ") === "models --json") {
  print({
    kind: "models", count: models.length, shown_count: models.length, more_count: 0,
    private_models_hidden: true, ids: models.map(m => m.id), models,
  });
} else if (args[0] === "acp") {
  const send = (message) => print({ jsonrpc: "2.0", ...message });
  const sessionId = "synthetic";
  const update = (update) => send({ method: "session/update", params: { sessionId, update } });
  const chunk = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  let model = models[0];
  const options = () => ({ configOptions: [
    { id: "model", currentValue: model.id, options: models.map(m => ({ value: m.id, name: m.name })) },
    ...(model.efforts.length ? [{ id: "effort", currentValue: "high", options: model.efforts.map(value => ({ value })) }] : []),
  ] });
  let promptId;
  const finish = () => {
    chunk("Synthetic ");
    chunk("reply complete.");
    update({ sessionUpdate: "usage_update", used: 37, size: 4096 });
    send({ id: promptId, result: { stopReason: "end_turn", usage: { inputTokens: 32, outputTokens: 5 } } });
  };
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params, result } = JSON.parse(line);
    const reply = (result) => send({ id, result });
    const fail = (code, message) => send({ id, error: { code, message } });
    record(method ?? result.outcome.optionId);
    if (method === "initialize" && params.protocolVersion === 1) {
      reply({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, audio: false, embeddedContext: true },
          mcpCapabilities: { http: true, sse: false, acp: false },
          sessionCapabilities: { list: {}, resume: {}, close: {}, systemPrompt: {} },
          _meta: { fx: { steering: true, sessionUsage: true, historyPages: true } },
        },
        agentInfo: { name: "fx", title: "fx", version: "0.0.21" },
        authMethods: [],
      });
    } else if (method === "session/new" || method === "session/resume") {
      if (method === "session/resume" && params.sessionId !== sessionId) { fail(-32602, "Session not found"); continue; }
      if (scenario === "signed-out") { fail(-32000, authHelp); continue; }
      for (const server of params.mcpServers) record(server.name + " " + (server.type ?? (isAbsolute(server.command) ? "absolute" : "relative")));
      reply({ sessionId, ...options() });
    } else if (method === "session/set_config_option") {
      record(params.configId + "=" + params.value);
      if (params.configId === "model") {
        const selected = models.find(m => m.id === params.value);
        if (!selected) { fail(-32602, "Unknown model"); continue; }
        model = selected;
      }
      reply(options());
    } else if (method === "session/prompt") {
      promptId = id;
      if (scenario === "cancel") chunk("Waiting");
      else if (scenario === "approval") send({
        id: "permission", method: "session/request_permission", params: {
          sessionId, toolCall: { kind: "edit", title: "Edit fruit.txt", toolCallId: "edit" },
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" },
                    { optionId: "deny", name: "Deny", kind: "reject_once" }],
        },
      });
      else finish();
    } else if (method === "session/cancel") {
      send({ id: promptId, result: { stopReason: "cancelled" } });
    } else if (id === "permission") finish();
    else fail(-32601, "Unexpected method");
  }
} else process.exit(2);
`,
  );
  return {
    cwd,
    dataDir: cwd,
    config: fakeProviderConfig("fx", "fx", binary),
    actions: () => NodeFS.readFileSync(log, "utf8").trim().split("\n"),
  };
};
