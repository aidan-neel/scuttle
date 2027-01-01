import { Database } from "bun:sqlite";
import { spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { Agent, AgentDelegation, ThreadDetail } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { type ScuttleServerHandle, startScuttleServer } from "../../src/server.ts";
import { RESUME_PROMPT } from "../../src/services/agent/agentWorkerResume.ts";
import { removeDir } from "./removeDir.ts";
import { signedInFetch } from "./signedIn.ts";

const hangUntilAborted = (input: HarnessTurnInput): Promise<HarnessTurnResult> =>
  new Promise((resolve) =>
    input.signal.addEventListener("abort", () => resolve({ interrupted: true }), { once: true }),
  );

const decodeAgents = Schema.decodeUnknownSync(Schema.Array(Agent));
const decodeDelegation = Schema.decodeUnknownSync(AgentDelegation);
const decodeDetail = Schema.decodeUnknownSync(ThreadDetail);

export const makeRestartHost = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-restart-"));
  const dbPath = NodePath.join(root, "state.sqlite");
  const prompts: string[] = [];
  let hangAutomatedTurns = false;
  let workersHang = true;
  let resumesHang = false;
  let hangMarker: string | null = null;
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
    (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      prompts.push(input.prompt);
      const isWorker = /^Task \(\w+\): /m.test(input.prompt);
      const isResume = input.prompt.includes(RESUME_PROMPT);
      if (hangMarker !== null && input.prompt.includes(hangMarker)) return hangUntilAborted(input);
      const hangs = isResume
        ? resumesHang
        : isWorker
          ? workersHang
          : hangAutomatedTurns && /Scuttle woke you|Hang/.test(input.prompt);
      return hangs ? hangUntilAborted(input) : Promise.resolve({ finalText: "Ok." });
    },
  );
  let server: ScuttleServerHandle | null = null;
  const start = async () => {
    server = await startScuttleServer({
      host: "127.0.0.1",
      port: 0,
      dbPath,
      dataDir: root,
      seedCwdProject: false,
    });
  };
  const stop = async () => {
    await server?.stop();
    server = null;
  };
  const request = async (path: string, method = "GET", body?: unknown): Promise<unknown> => {
    const response = await signedInFetch(server!)(`${server!.url}${path}`, {
      method,
      ...(body !== undefined
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  };
  const sql = <Row>(query: string, ...params: string[]): Row[] => {
    const db = new Database(dbPath);
    try {
      return db.query<Row, string[]>(query).all(...params);
    } finally {
      db.close();
    }
  };
  return {
    root,
    prompts,
    start,
    restart: async () => {
      await stop();
      await start();
    },
    request,
    sql,
    hangWakeups: (hang: boolean) => {
      hangAutomatedTurns = hang;
    },
    hangWorkers: (hang: boolean) => {
      workersHang = hang;
    },
    hangResumes: (hang: boolean) => {
      resumesHang = hang;
    },
    /** Holds every turn whose prompt contains the marker until a stop or restart ends it. */
    hangPromptsWith: (marker: string | null) => {
      hangMarker = marker;
    },
    captain: async () => {
      await request("/api/projects", "POST", { path: root, name: "restart" });
      const agent = decodeAgents(await request("/api/agents")).find((a) => a.projectPath === root);
      if (!agent) throw new Error("No captain was seeded.");
      return agent;
    },
    delegate: async (agent: Agent, title: string) =>
      decodeDelegation(
        await request(`/api/agents/${agent.id}/delegations`, "POST", {
          role: "small",
          kind: "task",
          title,
          brief: title,
          runtime: "local",
        }),
      ),
    turns: async (threadId: string) =>
      decodeDetail(await request(`/api/threads/${threadId}`)).turns,
    wakeups: async (threadId: string) =>
      decodeDetail(await request(`/api/threads/${threadId}`)).turns.filter((turn) =>
        turn.userMessage.includes("Scuttle woke you"),
      ),
    dispose: async () => {
      await stop();
      spy.mockRestore();
      removeDir(root);
    },
  };
};

export type RestartHost = ReturnType<typeof makeRestartHost>;
