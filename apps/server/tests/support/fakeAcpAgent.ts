import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { writeFakeScript } from "./fakeProvider.ts";

export interface FakeAcpAgent {
  readonly binaryPath: string;
  readonly calls: () => ReadonlyArray<{ readonly method: string; readonly params: unknown }>;
}

/**
 * Writes a fake ACP agent that answers each request method with a canned result and logs every
 * request it receives. `session/set_config_option` answers can be keyed by `<configId>=<value>`.
 */
export const writeFakeAcpAgent = (
  dir: string,
  results: Readonly<Record<string, unknown>>,
): FakeAcpAgent => {
  const logPath = NodePath.join(dir, "acp-calls.jsonl");
  const binaryPath = writeFakeScript(
    dir,
    "fake-acp-agent",
    `
import * as NodeFS from "node:fs";
if (process.argv.includes("--version")) {
  console.log("fake-acp 1.2.3");
  process.exit(0);
}
const results = ${JSON.stringify(results)};
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined || !msg.method) return;
  NodeFS.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ method: msg.method, params: msg.params }) + "\\n");
  const key = msg.method === "session/set_config_option" ? msg.method + ":" + msg.params.configId + "=" + msg.params.value : msg.method;
  const result = results[key] ?? results[msg.method];
  const reply = result === undefined
    ? { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } }
    : { jsonrpc: "2.0", id: msg.id, result };
  process.stdout.write(JSON.stringify(reply) + "\\n");
});
`,
  );

  const calls = () =>
    NodeFS.existsSync(logPath)
      ? NodeFS.readFileSync(logPath, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line): { method: string; params: unknown } => JSON.parse(line))
      : [];

  return { binaryPath, calls };
};
