import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { Project, ThreadDetail } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { type ScuttleServerHandle, startScuttleServer } from "../../src/server.ts";
import { writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { makeWaitUntil } from "../support/wait.ts";
import { signedInFetch } from "../support/signedIn.ts";

const waitUntil = makeWaitUntil(6_000, 20);

const QUESTIONS = {
  title: "Deploy Config",
  questions: [
    {
      id: "env",
      header: "Env",
      question: "Target environment?",
      options: [{ label: "Staging" }, { label: "Prod" }],
    },
    {
      header: "Flags",
      question: "Enable flags?",
      multiSelect: true,
      options: [{ label: "Canary" }, { label: "Metrics" }],
    },
  ],
};
const ANSWERS = { env: "Prod", Flags: ["Canary", "Metrics"] };
const ANSWER_MESSAGE = "Target environment?\nProd\n\nEnable flags?\nCanary, Metrics";

/** Asks once when told to, then ends its turn, and echoes any other message. */
const ASKING_PROVIDER = `
import * as NodeFS from "node:fs";
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const finish = (result) =>
  process.stdout.write(JSON.stringify({ type: "result", session_id: "sess-ask", is_error: false, result }) + "\\n");
rl.on("line", async (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.type !== "user") return;
  if (!JSON.stringify(msg).includes("Ask user via MCP")) return finish("Carried on");
  const source = process.argv[process.argv.indexOf("--mcp-config") + 1];
  const { scuttle } = JSON.parse(NodeFS.readFileSync(source, "utf8")).mcpServers;
  const response = await fetch(scuttle.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: scuttle.headers.Authorization },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "scuttle_ask_user", arguments: ${JSON.stringify(QUESTIONS)} } }),
  });
  finish(JSON.stringify((await response.json()).result.structuredContent));
});`;

/** Hands its MCP server to the test, which can still read an answer after this process is killed. */
const fakeMcpHandoverScript = (configPath: string) => `
import * as NodeFS from "node:fs";
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim() || JSON.parse(line).type !== "user") return;
  const source = process.argv[process.argv.indexOf("--mcp-config") + 1];
  NodeFS.copyFileSync(source, ${JSON.stringify(`${configPath}.partial`)});
  NodeFS.renameSync(${JSON.stringify(`${configPath}.partial`)}, ${JSON.stringify(configPath)});
});`;

const decodeToolResponse = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: Schema.Unknown }) }),
);

const askThroughMcp = async (configPath: string, args: unknown): Promise<unknown> => {
  const { scuttle } = JSON.parse(NodeFS.readFileSync(configPath, "utf8")).mcpServers;
  const response = await fetch(scuttle.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: scuttle.headers.Authorization },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "scuttle_ask_user", arguments: args },
    }),
  });
  return decodeToolResponse(await response.json()).result.structuredContent;
};

const decodeProject = Schema.decodeUnknownSync(Project);
const decodeDetail = Schema.decodeUnknownSync(ThreadDetail);

let stopServer: () => Promise<void> = async () => undefined;
afterEach(async () => {
  await stopServer();
  stopServer = async () => undefined;
});
// Windows holds the SQLite files open until the server stops.
const temp = useTempDirs();

const setupLiveServer = async (dir: string, fakeClaudeBody: string) => {
  const previousProbes = process.env.SCUTTLE_DISABLE_STARTUP_PROBES;
  process.env.SCUTTLE_DISABLE_STARTUP_PROBES = "1";
  const projectDir = NodePath.join(dir, "repo");
  NodeFS.mkdirSync(projectDir, { recursive: true });
  const dbPath = NodePath.join(dir, "state.sqlite");
  const start = () =>
    startScuttleServer({ host: "127.0.0.1", port: 0, dbPath, dataDir: dir, seedCwdProject: false });
  let handle: ScuttleServerHandle = await start();
  stopServer = async () => {
    await handle.stop();
    if (previousProbes === undefined) delete process.env.SCUTTLE_DISABLE_STARTUP_PROBES;
    else process.env.SCUTTLE_DISABLE_STARTUP_PROBES = previousProbes;
  };
  const api = (path: string, method = "GET", body?: unknown) =>
    signedInFetch(handle)(`${handle.url}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  const binaryPath = writeFakeScript(dir, "fake-claude-mcp", fakeClaudeBody);
  await api("/api/providers/claude", "PATCH", { binaryPath });
  const project = decodeProject(
    await (await api("/api/projects", "POST", { path: projectDir, name: "AskProj" })).json(),
  );
  const detail = async (threadId: string) =>
    decodeDetail(await (await api(`/api/threads/${threadId}`)).json());

  return {
    dbPath,
    api,
    detail,
    restart: async () => {
      await handle.stop();
      handle = await start();
    },
    startThread: async (prompt: string) =>
      decodeDetail(
        await (
          await api("/api/threads", "POST", {
            projectId: project.id,
            prompt,
            runtime: "local",
            branch: project.defaultBranch,
            modelSelection: {
              providerId: "claude",
              providerKind: "claude",
              model: "claude-sonnet-4-6",
            },
          })
        ).json(),
      ).thread.id,
    /** Waits until the asking turn has ended with its question still open. */
    openQuestion: async (threadId: string) => {
      let approvalId = "";
      await waitUntil(async () => {
        const { status } = (await detail(threadId)).thread;
        if (status.kind !== "needs-input" || status.turnEnded !== true) return false;
        approvalId = status.approvalId;
        return true;
      });
      return approvalId;
    },
  };
};

describe("scuttle_ask_user over live HTTP", () => {
  it("returns at once, and the answers start the next turn", async () => {
    const env = await setupLiveServer(temp.make("scuttle-mcp-ask-"), ASKING_PROVIDER);
    const threadId = await env.startThread("Ask user via MCP");
    const approvalId = await env.openQuestion(threadId);

    const asked = await env.detail(threadId);
    expect(asked.turns).toHaveLength(1);
    expect(asked.turns[0]?.status).toBe("completed");
    expect(asked.turns[0]?.approvals[0]?.status).toBe("pending");
    const result = Schema.decodeUnknownSync(
      Schema.fromJsonString(
        Schema.Struct({ status: Schema.Literal("asked"), next: Schema.String }),
      ),
    )(asked.turns[0]?.assistantMessage ?? "");
    const tool = SCUTTLE_MCP_TOOLS.find((entry) => entry.name === "scuttle_ask_user");
    for (const text of [tool?.description, result.next]) {
      expect(text).toContain("Continue independent work.");
      expect(text).toContain("End your turn when nothing else can proceed.");
      expect(text).toContain("next message");
    }

    const path = `/api/threads/${threadId}/approvals/${approvalId}`;
    expect((await env.api(path, "POST", {})).status).toBe(400);
    expect((await env.api(path, "POST", { answers: ANSWERS })).status).toBe(204);
    await waitUntil(async () => (await env.detail(threadId)).turns[1]?.status === "completed");

    const answered = await env.detail(threadId);
    expect(answered.turns[1]?.userMessage).toBe(ANSWER_MESSAGE);
    expect(answered.turns[1]?.assistantMessage).toBe("Carried on");
    expect(answered.turns[0]?.approvals[0]).toMatchObject({
      status: "resolved",
      answers: ANSWERS,
    });
    await waitUntil(async () => (await env.detail(threadId)).thread.status.kind === "idle");

    const db = new Database(env.dbPath, { readonly: true });
    const row = db
      .query<{ readonly answers_json: string | null; readonly dismissed: number }, [string]>(
        "SELECT answers_json, dismissed FROM approvals WHERE id = ?",
      )
      .get(approvalId);
    db.close();
    expect(row?.dismissed).toBe(0);
    expect(JSON.parse(row?.answers_json ?? "{}")).toEqual(ANSWERS);
    expect((await env.api(path, "POST", { answers: ANSWERS })).status).not.toBe(204);
  });

  it("keeps the question open across a restart", async () => {
    const env = await setupLiveServer(temp.make("scuttle-mcp-restart-"), ASKING_PROVIDER);
    const threadId = await env.startThread("Ask user via MCP");
    const approvalId = await env.openQuestion(threadId);

    await env.restart();
    expect(await env.openQuestion(threadId)).toBe(approvalId);
    const path = `/api/threads/${threadId}/approvals/${approvalId}`;
    expect((await env.api(path, "POST", { answers: ANSWERS })).status).toBe(204);
    await waitUntil(async () => (await env.detail(threadId)).turns[1]?.status === "completed");
    expect((await env.detail(threadId)).turns[1]?.userMessage).toBe(ANSWER_MESSAGE);
  });

  it("closes the question when the turn is stopped", async () => {
    const dir = temp.make("scuttle-mcp-int-");
    const mcpConfigPath = NodePath.join(dir, "mcp-config.json");
    const env = await setupLiveServer(dir, fakeMcpHandoverScript(mcpConfigPath));
    const threadId = await env.startThread("Interrupt while asking");
    await waitUntil(() => NodeFS.existsSync(mcpConfigPath));
    expect(await askThroughMcp(mcpConfigPath, QUESTIONS)).toMatchObject({ status: "asked" });
    const running = await env.detail(threadId);
    expect(running.thread.status.kind).toBe("needs-input");
    expect(running.thread.status).not.toHaveProperty("turnEnded");

    expect((await env.api(`/api/threads/${threadId}/interrupt`, "POST")).status).toBe(204);
    await waitUntil(async () => (await env.detail(threadId)).turns[0]?.status === "interrupted");
    const stopped = await env.detail(threadId);
    expect(stopped.thread.status.kind).toBe("idle");
    expect(stopped.turns).toHaveLength(1);
    expect(stopped.turns[0]?.approvals[0]).toMatchObject({ status: "resolved", dismissed: true });
  });
});
