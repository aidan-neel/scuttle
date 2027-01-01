import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { writeFakeScript } from "./fakeProvider.ts";

export interface FakeAcpAgent {
  readonly binaryPath: string;
  readonly calls: () => ReadonlyArray<{ readonly method: string; readonly params: unknown }>;
  readonly launches: () => ReadonlyArray<ReadonlyArray<string>>;
}

/**
 * Writes a fake ACP agent that answers each request method with a canned result and logs every
 * request and launch argv it receives. `session/set_config_option` answers can be keyed by `<configId>=<value>`.
 * A method listed in `errors` answers with that JSON-RPC error instead. Messages listed in `sends` go
 * out before that method's answer, which waits for a reply to each one with an `id`. Those replies
 * are logged as `reply:<id>`.
 */
export const writeFakeAcpAgent = (
  dir: string,
  results: Readonly<Record<string, unknown>>,
  errors: Readonly<
    Record<string, { readonly code: number; readonly message: string; readonly data?: string }>
  > = {},
  sends: Readonly<Record<string, ReadonlyArray<Readonly<Record<string, unknown>>>>> = {},
): FakeAcpAgent => {
  const logPath = NodePath.join(dir, "acp-calls.jsonl");
  const launchPath = NodePath.join(dir, "acp-launches.jsonl");
  const binaryPath = writeFakeScript(
    dir,
    "fake-acp-agent",
    `
import * as NodeFS from "node:fs";
if (process.argv.includes("--version")) {
  console.log("fake-acp 1.2.3");
  process.exit(0);
}
NodeFS.appendFileSync(${JSON.stringify(launchPath)}, JSON.stringify(process.argv.slice(2)) + "\\n");
const results = ${JSON.stringify(results)};
const errors = ${JSON.stringify(errors)};
const sends = ${JSON.stringify(sends)};
const waiting = new Map();
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const log = (method, params) =>
  NodeFS.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ method, params }) + "\\n");
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    log("reply:" + msg.id, msg.result ?? msg.error);
    waiting.get(msg.id)?.();
    return;
  }
  if (msg.id === undefined) return;
  log(msg.method, msg.params);
  for (const message of sends[msg.method] ?? []) {
    const replied = message.id === undefined
      ? undefined
      : new Promise((resolve) => waiting.set(message.id, resolve));
    write(message);
    await replied;
  }
  const key = msg.method === "session/set_config_option" ? msg.method + ":" + msg.params.configId + "=" + msg.params.value : msg.method;
  const result = results[key] ?? results[msg.method];
  const error = errors[msg.method] ?? (result === undefined ? { code: -32601, message: "Method not found" } : undefined);
  write(error ? { id: msg.id, error } : { id: msg.id, result });
});
`,
  );

  const readLines = (path: string) =>
    NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
  const calls = () =>
    readLines(logPath).map((line): { method: string; params: unknown } => JSON.parse(line));
  const launches = () => readLines(launchPath).map((line): string[] => JSON.parse(line));

  return { binaryPath, calls, launches };
};
