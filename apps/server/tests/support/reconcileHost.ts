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
import * as completionCheck from "../../src/services/agent/completionCheck.ts";
import type { CompletionProbe } from "../../src/services/agent/completionCheck.ts";
import { until } from "./crewHarness.ts";

const decodeAgents = Schema.decodeUnknownSync(Schema.Array(Agent));
const decodeDelegation = Schema.decodeUnknownSync(AgentDelegation);
const decodeDetail = Schema.decodeUnknownSync(ThreadDetail);

const removeDir = async (dir: string) => {
  await until(() => {
    try {
      NodeFS.rmSync(dir, { recursive: true, force: true });
      return !NodeFS.existsSync(dir);
    } catch {
      return false;
    }
  });
};

/** A server on a file database that can stop and start again over the same state. */
export const makeRestartHost = (options: { readonly completionProbe?: CompletionProbe } = {}) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-reconcile-"));
  const dbPath = NodePath.join(root, "state.sqlite");
  const prompts: string[] = [];
  let workersHang = true;
  let resumesHang = false;
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
    (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      prompts.push(input.prompt);
      const isWorker = /^Task \(\w+\): /m.test(input.prompt);
      const isResume = input.prompt.includes(RESUME_PROMPT);
      const hangs = isResume ? resumesHang : isWorker ? workersHang : false;
      if (!hangs) return Promise.resolve({ finalText: "Ok." });
      return new Promise((resolve) =>
        input.signal.addEventListener("abort", () => resolve({ interrupted: true }), {
          once: true,
        }),
      );
    },
  );
  const probeSpy = options.completionProbe
    ? spyOn(completionCheck, "makeCompletionProbe").mockReturnValue(options.completionProbe)
    : null;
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
    const response = await fetch(`${server!.url}${path}`, {
      method,
      ...(body !== undefined
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  };
  const withDb = <T>(fn: (db: Database) => T): T => {
    const db = new Database(dbPath);
    try {
      return fn(db);
    } finally {
      db.close();
    }
  };
  const captain = async () => {
    await request("/api/projects", "POST", { path: root, name: "reconcile" });
    const agent = decodeAgents(await request("/api/agents")).find((a) => a.projectPath === root);
    if (!agent) throw new Error("No captain was seeded.");
    return agent;
  };
  const delegate = async (
    agent: Agent,
    title: string,
    kind: "task" | "pr" = "task",
  ): Promise<AgentDelegation> =>
    decodeDelegation(
      await request(`/api/agents/${agent.id}/delegations`, "POST", {
        role: "small",
        kind,
        title,
        brief: title,
        runtime: "local",
      }),
    );
  const wakeups = async (threadId: string) =>
    decodeDetail(await request(`/api/threads/${threadId}`)).turns.filter((turn) =>
      turn.userMessage.includes("Scuttle woke you"),
    );

  return {
    prompts,
    start,
    stop,
    restart: async () => {
      await stop();
      await start();
    },
    request,
    withDb,
    captain,
    delegate,
    wakeups,
    hangWorkers: (hang: boolean) => {
      workersHang = hang;
    },
    hangResumes: (hang: boolean) => {
      resumesHang = hang;
    },
    dispose: async () => {
      await stop();
      spy.mockRestore();
      probeSpy?.mockRestore();
      await removeDir(root);
    },
  };
};
