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
const models = [
  { id: "demo/small", name: "Demo Small", efforts: [] },
  { id: "demo/large", name: "Demo Large", efforts: ["auto", "low", "high"] },
];
if (args[0] === "--version") {
  console.log("fx v0.0.21");
} else if (args.join(" ") === "status --json") {
  print(scenario === "other" ? {} : {
    kind: "status", auth: scenario === "signed-out" ? "missing" : "configured provider",
    model: "demo/large", effort: "high",
  });
} else if (args.join(" ") === "models --json") {
  print({ kind: "models", ids: scenario === "empty" ? [] : models.map(m => m.id), models });
} else if (args[0] === "acp") {
  const send = (message) => print({ jsonrpc: "2.0", ...message });
  const sessionId = "synthetic";
  const update = (update) => send({ method: "session/update", params: { sessionId, update } });
  const chunk = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  const options = (model) => ({ configOptions: [
    { id: "model", currentValue: model, options: models.map(m => ({ value: m.id, name: m.name })) },
    { id: "effort", currentValue: "high", options: [{ value: "low" }, { value: "high" }] },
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
      reply({ protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } });
    } else if (method === "session/new" || method === "session/resume") {
      if (scenario === "auth") { fail(-32000, "Authentication required"); continue; }
      if (method === "session/resume" && params.sessionId !== sessionId) { fail(-32602, "Unknown session"); continue; }
      for (const server of params.mcpServers) record(server.name + " " + (server.type ?? (isAbsolute(server.command) ? "absolute" : "relative")));
      reply({ sessionId, ...options("demo/small") });
    } else if (method === "session/set_config_option") {
      record(params.configId + "=" + params.value);
      if (params.configId === "model" && !models.some(m => m.id === params.value)) fail(-32602, "Unknown model");
      else reply(options(params.value));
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
