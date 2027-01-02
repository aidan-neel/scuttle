import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import type { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { CaptainService } from "../../src/services/captain/CaptainService.ts";
import {
  CAPTAIN_WAKEUP_PROMPT,
  DELEGATION_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { runtimeLogLines } from "../support/runtimeLogLines.ts";
import { makeWaitUntil } from "../support/wait.ts";
import { removeDir } from "../support/removeDir.ts";

const waitUntil = makeWaitUntil(4_000, 5);

const DEBOUNCE_MS = 15;
const QUIET_MS = 120;
const SETTLED_PROMPTS: ReadonlyArray<string> = [CAPTAIN_WAKEUP_PROMPT, DELEGATION_WAKEUP_PROMPT];

const makeGate = () => Promise.withResolvers<string>();
type Gate = ReturnType<typeof makeGate>;

// A turn whose prompt contains a key runs until that key's gate opens. Deltas repeat worker
// titles, so parent turns only match keys that no worker uses.
const makeGates = () => {
  const gates = new Map<string, Gate>();
  const gate = (key: string) => {
    const existing = gates.get(key) ?? makeGate();
    gates.set(key, existing);
    return existing;
  };
  const replyFor = (prompt: string): Promise<string> => {
    const parentTurn = prompt.includes("_delta ") || prompt.includes("Worker question from");
    for (const [key, entry] of gates) {
      const workerKey = key.startsWith("WORK-");
      if (prompt.includes(key) && !(parentTurn && workerKey)) return entry.promise;
    }
    return Promise.resolve("Ok.");
  };
  return { gate, replyFor };
};

const makeRuntime = (root: string, wakeupDebounceMs: number) =>
  ManagedRuntime.make(
    makeAppLayer({ dbPath: ":memory:", dataDir: root, seedCwdProject: false }, undefined, {
      wakeupDebounceMs,
      enableCheckInScheduler: false,
    }),
  );

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) removeDir(roots.pop()!);
});

const withCrew = async (
  body: (crew: Awaited<ReturnType<typeof makeCrew>>) => Promise<void>,
  options: { readonly debounceMs?: number } = {},
) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-wakeup-"));
  roots.push(root);
  const { gate, replyFor } = makeGates();
  const prompts: string[] = [];
  const onAbort = (signal: AbortSignal) =>
    new Promise<{ interrupted: true }>((resolve) =>
      signal.addEventListener("abort", () => resolve({ interrupted: true }), { once: true }),
    );
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput) => {
      prompts.push(input.prompt);
      const reply = replyFor(input.prompt).then((finalText) => ({ finalText }));
      return await Promise.race([reply, onAbort(input.signal)]);
    },
  );
  const runtime = makeRuntime(root, options.debounceMs ?? DEBOUNCE_MS);
  try {
    await body(await makeCrew({ root, runtime, gate, prompts }));
  } finally {
    spy.mockRestore();
    await runtime.dispose();
  }
};

const makeCrew = async (input: {
  readonly root: string;
  readonly runtime: ReturnType<typeof makeRuntime>;
  readonly gate: (key: string) => Gate;
  readonly prompts: string[];
}) => {
  const { runtime, gate, prompts } = input;
  const { agents, threads, db, agent, projectId } = await runtime.runPromise(
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const agentService = yield* AgentService.AgentService;
      const project = yield* projects.create({ path: input.root, name: "wakeup" });
      const captain = (yield* agentService.list()).find((a) => a.projectId === project.id)!;
      return {
        agents: agentService,
        threads: yield* ThreadService.ThreadService,
        db: (yield* Sqlite.SqliteDatabase).db,
        agent: captain,
        projectId: project.id,
      };
    }),
  );
  const run = runtime.runPromise;
  const turns = async (
    threadId: ThreadId = agent.primaryThreadId,
  ): Promise<ReadonlyArray<ThreadTurn>> => (await run(threads.getDetail(threadId))).turns;
  const wakeups = async (threadId?: ThreadId) =>
    (await turns(threadId)).filter((t) => SETTLED_PROMPTS.includes(t.userMessage));
  const read = (id: AgentDelegationId) => readDelegationByDelegationId(db, id)!;
  const settledWakeups = (count: number, threadId?: ThreadId) =>
    pollUntil(async () => {
      const list = await wakeups(threadId);
      return list.length === count && list.every((t) => t.status !== "running");
    });
  return {
    agents,
    threads,
    captains: await run(CaptainService),
    agent,
    projectId,
    gate,
    prompts,
    run,
    db,
    turns,
    wakeups,
    read,
    settledWakeups,
    delegate: (key: string): Promise<AgentDelegation> =>
      run(
        agents.delegateTask(agent.id, {
          role: "small",
          kind: "task",
          title: key,
          brief: key,
          runtime: "local",
        }),
      ),
    finish: async (d: AgentDelegation, key: string, report = `${key} report`) => {
      gate(key).resolve(report);
      await waitUntil(() => read(d.id).status === "completed");
    },
  };
};

const pollUntil = async (fn: () => Promise<boolean>, ms = 4_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(5)) if (await fn()) return;
  throw new Error("Timed out waiting for condition.");
};

describe("delegation wakeup", () => {
  it("wakes an idle captain with the worker's result when its only worker completes", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      const d = await crew.delegate("WORK-A");
      await Bun.sleep(QUIET_MS);
      expect(await crew.wakeups()).toHaveLength(0);

      const report =
        "WORK-A report ".repeat(20) +
        "src/a.ts: tests, typecheck and lint passed " +
        "x".repeat(600);
      await crew.finish(d, "WORK-A", report);
      await crew.settledWakeups(1);
      const [wake] = await crew.wakeups();
      expect(wake).toMatchObject({ origin: "system", status: "completed" });
      const prompt = crew.prompts.find((p) => p.includes(CAPTAIN_WAKEUP_PROMPT))!;
      expect(prompt).toContain("Newly settled delegations:");
      expect(prompt).toContain(report.slice(0, 797) + "...");
      expect(crew.read(d.id).parentNotifiedAt).toBeDefined();
    }));

  it("wakes the captain when its only worker fails", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A").promise.catch(() => undefined);
      const d = await crew.delegate("WORK-A");
      crew.gate("WORK-A").reject(new Error("worker crashed"));
      await crew.settledWakeups(1);
      expect(crew.read(d.id).status).toBe("failed");
    }));

  it.each([false, true])("wakes a thread without an agent (captain: %p)", (captain) =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      const parent = await crew.run(
        crew.threads.createIdle({
          projectId: crew.projectId,
          title: "Plain parent",
          runtime: "local",
          branch: "main",
          modelSelection: crew.agent.modelSelection,
        }),
      );
      if (captain) await crew.run(crew.captains.promoteThread(parent.id, { name: "Captain" }));
      const d = await crew.run(
        crew.agents.delegateFromThread(parent.id, {
          title: "WORK-A",
          brief: "WORK-A",
          runtime: "local",
        }),
      );
      await crew.finish(d, "WORK-A");
      await crew.settledWakeups(1, parent.id);
      const expected = captain ? CAPTAIN_WAKEUP_PROMPT : DELEGATION_WAKEUP_PROMPT;
      const prompt = crew.prompts.find((p) => p.includes(expected))!;
      expect(prompt).toContain("<scuttle_thread_delta");
      expect(await crew.wakeups()).toHaveLength(0);
    }),
  );

  it("coalesces workers that settle within the debounce window into one wakeup", () =>
    withCrew(
      async (crew) => {
        crew.gate("WORK-A");
        crew.gate("WORK-B");
        const a = await crew.delegate("WORK-A");
        const b = await crew.delegate("WORK-B");
        await Promise.all([crew.finish(a, "WORK-A"), crew.finish(b, "WORK-B")]);
        await crew.settledWakeups(1);
        await Bun.sleep(QUIET_MS);
        expect(await crew.wakeups()).toHaveLength(1);
      },
      { debounceMs: 60 },
    ));

  it("does not wake the captain for a canceled worker", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      const d = await crew.delegate("WORK-A");
      await crew.run(crew.agents.cancelDelegationById(d.id));
      expect(crew.read(d.id).status).toBe("canceled");
      await Bun.sleep(QUIET_MS);
      expect(await crew.turns()).toHaveLength(0);
    }));

  it("wakes the captain for a finished worker once the last sibling is canceled", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("WORK-B");
      const a = await crew.delegate("WORK-A");
      const b = await crew.delegate("WORK-B");
      await crew.finish(a, "WORK-A");
      await crew.run(crew.agents.cancelDelegationById(b.id));
      await crew.settledWakeups(1);
    }));

  it("holds the wakeup while the parent's turn runs and sends it once that turn ends", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("USER-BUSY");
      const d = await crew.delegate("WORK-A");
      await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "USER-BUSY" }));
      await crew.finish(d, "WORK-A");
      await Bun.sleep(QUIET_MS);
      expect(await crew.wakeups()).toHaveLength(0);

      crew.gate("USER-BUSY").resolve("Answered.");
      await crew.settledWakeups(1);
      expect((await crew.turns()).map((t) => t.origin ?? "user")).toEqual(["user", "system"]);
    }));

  it("logs one queued wakeup when the parent's running turn holds it", () =>
    withCrew(async (crew) => {
      using info = spyOn(console, "info").mockImplementation(() => undefined);
      crew.gate("WORK-A");
      crew.gate("USER-BUSY");
      const d = await crew.delegate("WORK-A");
      await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "USER-BUSY" }));
      await crew.finish(d, "WORK-A");
      await Bun.sleep(QUIET_MS);
      crew.gate("USER-BUSY").resolve("Answered.");
      await crew.settledWakeups(1);

      const threadId = crew.agent.primaryThreadId;
      const wakeupLines = runtimeLogLines(info.mock.calls).filter((line) =>
        line.includes("event=wakeup."),
      );
      expect(wakeupLines).toEqual([
        `[scuttle] event=wakeup.queued threadId=${threadId} reason=all_workers_settled`,
        `[scuttle] event=wakeup.sent threadId=${threadId} reason=all_workers_settled`,
      ]);
    }));

  it("still wakes the captain after the user stops the turn that held the wakeup", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("USER-BUSY");
      const d = await crew.delegate("WORK-A");
      await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "USER-BUSY" }));
      await crew.finish(d, "WORK-A");
      await Bun.sleep(QUIET_MS);
      await crew.run(crew.threads.interrupt(crew.agent.primaryThreadId));
      await crew.settledWakeups(1);
    }));

  it("lets a queued user message run first and carry the result, without a second wakeup", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("USER-BUSY");
      const d = await crew.delegate("WORK-A");
      await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "USER-BUSY" }));
      await crew.run(
        crew.threads.dispatchTurn(crew.agent.primaryThreadId, {
          prompt: "USER-QUEUED",
          mode: "queue",
        }),
      );
      await crew.finish(d, "WORK-A");
      await Bun.sleep(QUIET_MS);
      crew.gate("USER-BUSY").resolve("Answered.");
      await waitUntil(() => crew.read(d.id).parentNotifiedAt !== undefined);
      await Bun.sleep(QUIET_MS);
      const queued = crew.prompts.find((p) => p.includes("USER-QUEUED"))!;
      expect(queued).toContain("WORK-A report");
      expect(await crew.wakeups()).toHaveLength(0);
    }));

  it("wakes again when a follow-up sent during the wakeup turn settles after that turn", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("FIX-IT");
      const wakeGate = crew.gate(CAPTAIN_WAKEUP_PROMPT);
      const d = await crew.delegate("WORK-A");
      await crew.finish(d, "WORK-A");
      await pollUntil(async () => (await crew.wakeups()).length === 1);

      await crew.run(crew.agents.messageDelegation(d.id, "FIX-IT"));
      wakeGate.resolve("Asked for a fix.");
      await crew.settledWakeups(1);
      expect(crew.read(d.id)).toMatchObject({ status: "running" });
      expect(crew.read(d.id).parentNotifiedAt).toBeUndefined();

      await crew.finish(d, "FIX-IT");
      await crew.settledWakeups(2);
      expect(crew.prompts.at(-1)).toContain("FIX-IT report");
    }));

  it("wakes again when a follow-up settles before the wakeup turn that sent it ends", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("FIX-IT");
      const wakeGate = crew.gate(CAPTAIN_WAKEUP_PROMPT);
      const d = await crew.delegate("WORK-A");
      await crew.finish(d, "WORK-A");
      await pollUntil(async () => (await crew.wakeups()).length === 1);

      await crew.run(crew.agents.messageDelegation(d.id, "FIX-IT"));
      await crew.finish(d, "FIX-IT");
      await Bun.sleep(QUIET_MS);
      expect(await crew.wakeups()).toHaveLength(1);
      wakeGate.resolve("Asked for a fix.");
      await crew.settledWakeups(2);
      expect(crew.read(d.id).parentNotifiedAt).toBeDefined();
    }));

  it("does not wake the captain again for a result it was already notified of", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("WORK-B");
      const a = await crew.delegate("WORK-A");
      await crew.finish(a, "WORK-A");
      await crew.settledWakeups(1);
      await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Thanks" }));
      const b = await crew.delegate("WORK-B");
      await crew.run(crew.agents.cancelDelegationById(b.id));
      await Bun.sleep(QUIET_MS);
      expect(await crew.wakeups()).toHaveLength(1);
    }));

  it("does not retry a wakeup turn that failed", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      const wakeGate = crew.gate(CAPTAIN_WAKEUP_PROMPT);
      wakeGate.promise.catch(() => undefined);
      const d = await crew.delegate("WORK-A");
      wakeGate.reject(new Error("provider down"));
      await crew.finish(d, "WORK-A");
      await crew.settledWakeups(1);
      await Bun.sleep(QUIET_MS);
      expect((await crew.wakeups()).map((t) => t.status)).toEqual(["failed"]);
      expect(crew.read(d.id).parentNotifiedAt).toBeUndefined();
    }));

  it("keeps a steered worker's delegation running and wakes the captain when the steer finishes", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("STEER-IT");
      const d = await crew.delegate("WORK-A");
      await crew.run(
        crew.threads.dispatchTurn(d.childThreadId, { prompt: "STEER-IT", mode: "steer" }),
      );
      await pollUntil(async () =>
        (await crew.turns(d.childThreadId)).some((t) => t.status === "interrupted"),
      );
      await Bun.sleep(QUIET_MS);
      expect(crew.read(d.id).status).toBe("running");
      await crew.finish(d, "STEER-IT");
      await crew.settledWakeups(1);
    }));

  it("asks an idle captain a worker's question at once and still wakes it for both results", () =>
    withCrew(async (crew) => {
      crew.gate("WORK-A");
      crew.gate("WORK-B");
      const a = await crew.delegate("WORK-A");
      const b = await crew.delegate("WORK-B");
      await crew.finish(b, "WORK-B");
      const answered = await crew.run(
        crew.agents.askParentByDelegation(a.id, { question: "Which branch?" }),
      );
      expect(answered).toMatchObject({ status: "answered", answer: "Ok." });
      expect((await crew.turns())[0]?.userMessage).toContain("Which branch?");

      await crew.finish(a, "WORK-A");
      await crew.settledWakeups(1);
      const wake = crew.prompts.find((p) => p.includes(CAPTAIN_WAKEUP_PROMPT))!;
      expect(wake).toContain("WORK-A report");
      expect(wake).toContain("WORK-B report");
    }));
});
