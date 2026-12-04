import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { Agent, AgentDelegation, ThreadDetail } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { type ScuttleServerHandle, startScuttleServer } from "../../src/server.ts";
import { MAX_RESTART_RESUMES } from "../../src/services/agent/agentMaintenanceStore.ts";
import { RESUME_PROMPT } from "../../src/services/agent/agentWorkerResume.ts";
import { until } from "../support/crewHarness.ts";
import { runtimeLogLines } from "../support/runtimeLogLines.ts";

const QUIET_MS = 500;

const decodeAgents = Schema.decodeUnknownSync(Schema.Array(Agent));
const decodeDelegation = Schema.decodeUnknownSync(AgentDelegation);
const decodeDetail = Schema.decodeUnknownSync(ThreadDetail);

const makeHost = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-restart-"));
  const dbPath = NodePath.join(root, "state.sqlite");
  const prompts: string[] = [];
  let hangAutomatedTurns = false;
  let workersHang = true;
  let resumesHang = false;
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
    (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      prompts.push(input.prompt);
      const isWorker = /^Task \(\w+\): /m.test(input.prompt);
      const isResume = input.prompt.includes(RESUME_PROMPT);
      const hangs = isResume
        ? resumesHang
        : isWorker
          ? workersHang
          : hangAutomatedTurns && /Scuttle woke you|Hang/.test(input.prompt);
      if (!hangs) return Promise.resolve({ finalText: "Ok." });
      return new Promise((resolve) =>
        input.signal.addEventListener("abort", () => resolve({ interrupted: true }), {
          once: true,
        }),
      );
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
    const response = await fetch(`${server!.url}${path}`, {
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
    wakeups: async (threadId: string) =>
      decodeDetail(await request(`/api/threads/${threadId}`)).turns.filter((turn) =>
        turn.userMessage.includes("Scuttle woke you"),
      ),
    dispose: async () => {
      await stop();
      spy.mockRestore();
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
};

describe("restarting the server while delegated workers run", () => {
  let host: ReturnType<typeof makeHost>;
  let captain: Agent;
  beforeEach(async () => {
    host = makeHost();
    await host.start();
    captain = await host.captain();
  });
  afterEach(() => host.dispose());

  const settledWakeups = (count: number) =>
    until(async () => {
      const wakeups = await host.wakeups(captain.primaryThreadId);
      return wakeups.length === count && wakeups.every((turn) => turn.status !== "running");
    });

  const statusOf = (delegationId: string) =>
    host.sql<{ status: string }>(
      "SELECT status FROM agent_delegations WHERE id = ?",
      delegationId,
    )[0]?.status;

  it("resumes every interrupted worker and wakes the captain once they finish", async () => {
    using info = spyOn(console, "info").mockImplementation(() => undefined);
    const parser = await host.delegate(captain, "Parser");
    const lexer = await host.delegate(captain, "Lexer");
    await host.restart();

    await settledWakeups(1);
    expect(host.prompts.filter((prompt) => prompt.includes(RESUME_PROMPT))).toHaveLength(2);
    expect(statusOf(parser.id)).toBe("completed");
    expect(statusOf(lexer.id)).toBe("completed");
    const lines = runtimeLogLines(info.mock.calls);
    for (const worker of [parser, lexer]) {
      expect(lines).toContain(
        `[scuttle] event=worker.resumed threadId=${worker.childThreadId} delegationId=${worker.id}`,
      );
    }
    const prompt = host.prompts.at(-1) ?? "";
    expect(prompt).toContain("Newly settled delegations:");
    expect(prompt).toContain("[completed]");
    expect(prompt).toContain("Parser");
    expect(prompt).toContain("Lexer");
    expect(
      host.sql<{ parent_notified_at: string | null }>(
        "SELECT parent_notified_at FROM agent_delegations WHERE parent_notified_at IS NULL",
      ),
    ).toEqual([]);

    await host.restart();
    await Bun.sleep(QUIET_MS);
    expect(await host.wakeups(captain.primaryThreadId)).toHaveLength(1);
  });

  it("keeps a resumed worker running without waking the captain", async () => {
    host.hangResumes(true);
    const parser = await host.delegate(captain, "Parser");
    await host.restart();

    await until(async () => host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT)));
    expect(statusOf(parser.id)).toBe("running");
    await Bun.sleep(QUIET_MS);
    expect(await host.wakeups(captain.primaryThreadId)).toHaveLength(0);
  });

  it("cancels a worker that restarts keep interrupting and wakes the captain", async () => {
    host.hangResumes(true);
    const parser = await host.delegate(captain, "Parser");
    for (let restart = 1; restart <= MAX_RESTART_RESUMES; restart += 1) {
      await host.restart();
      await until(
        async () =>
          host.prompts.filter((prompt) => prompt.includes(RESUME_PROMPT)).length === restart,
      );
    }
    await host.restart();

    await settledWakeups(1);
    expect(statusOf(parser.id)).toBe("canceled");
    const prompt = host.prompts.at(-1) ?? "";
    expect(prompt).toContain("[canceled]");
    expect(prompt).toContain("server restarts too many times");
  });

  it("wakes the captain again when a second restart interrupts the wakeup", async () => {
    await host.delegate(captain, "Parser");
    host.hangWakeups(true);
    await host.restart();
    await until(async () => (await host.wakeups(captain.primaryThreadId)).length === 1);

    host.hangWakeups(false);
    await host.restart();
    await until(async () =>
      (await host.wakeups(captain.primaryThreadId)).some((turn) => turn.status === "completed"),
    );
    expect(host.prompts.at(-1)).toContain("Parser");
  });

  it("wakes the captain again when a restart interrupts the wakeup for a finished worker", async () => {
    host.hangWorkers(false);
    host.hangWakeups(true);
    await host.delegate(captain, "Parser");
    await until(async () => (await host.wakeups(captain.primaryThreadId)).length === 1);

    host.hangWakeups(false);
    await host.restart();
    await until(async () =>
      (await host.wakeups(captain.primaryThreadId)).some((turn) => turn.status === "completed"),
    );
    expect(host.prompts.at(-1)).toContain("Parser");
  });

  it("wakes the captain when a restart interrupts a message sent now over the wakeup", async () => {
    await host.delegate(captain, "Parser");
    host.hangWakeups(true);
    await host.restart();
    await until(async () => (await host.wakeups(captain.primaryThreadId)).length === 1);
    const thread = `/api/threads/${captain.primaryThreadId}`;
    await host.request(`${thread}/turns`, "POST", { prompt: "Hang on, which worker was that?" });
    const [queued] = host.sql<{ id: string }>(
      "SELECT id FROM queued_turns WHERE thread_id = ?",
      captain.primaryThreadId,
    );
    await host.request(`${thread}/queue/${queued!.id}/promote`, "POST");
    await settledWakeups(1);

    host.hangWakeups(false);
    await host.restart();
    await settledWakeups(2);
    expect(host.prompts.at(-1)).toContain("Parser");
  });

  it("leaves a wakeup for a finished worker alone once the user stopped it", async () => {
    host.hangWorkers(false);
    host.hangWakeups(true);
    await host.delegate(captain, "Parser");
    await until(async () => (await host.wakeups(captain.primaryThreadId)).length === 1);
    await host.request(`/api/threads/${captain.primaryThreadId}/interrupt`, "POST", {});
    await settledWakeups(1);

    await host.restart();
    await Bun.sleep(QUIET_MS);
    expect(await host.wakeups(captain.primaryThreadId)).toHaveLength(1);
  });

  it("leaves a wakeup the user stopped alone after the next restart", async () => {
    await host.delegate(captain, "Parser");
    host.hangWakeups(true);
    await host.restart();
    await until(async () => (await host.wakeups(captain.primaryThreadId)).length === 1);
    await host.request(`/api/threads/${captain.primaryThreadId}/interrupt`, "POST", {});
    await settledWakeups(1);

    await host.restart();
    await Bun.sleep(QUIET_MS);
    expect(await host.wakeups(captain.primaryThreadId)).toHaveLength(1);
  });

  it("does not wake the captain for a worker the user canceled before the restart", async () => {
    const worker = await host.delegate(captain, "Parser");
    await host.request(`/api/delegations/${worker.id}/cancel`, "POST", {});
    await host.restart();
    await Bun.sleep(QUIET_MS);
    expect(await host.wakeups(captain.primaryThreadId)).toHaveLength(0);
  });

  it("resumes a worker and its own crew, and wakes each parent for its own workers", async () => {
    const lead = await host.delegate(captain, "Lead");
    await host.request(`/api/threads/${lead.childThreadId}/delegations`, "POST", {
      role: "small",
      kind: "task",
      title: "Nested",
      brief: "Nested",
      runtime: "local",
    });
    await host.restart();

    await settledWakeups(1);
    expect(host.prompts.at(-1)).toContain("Lead");
    expect(host.prompts.filter((prompt) => prompt.includes(RESUME_PROMPT))).toHaveLength(2);
    await until(async () => (await host.wakeups(lead.childThreadId)).length === 1);
    expect(host.prompts.some((prompt) => /\[completed\].*Nested/.test(prompt))).toBe(true);
  });
});
