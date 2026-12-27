import { spyOn } from "bun:test";
import { ScheduledTask } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PrWatchService } from "../../src/services/PrWatchService.ts";
import { ScheduledTaskService } from "../../src/services/ScheduledTaskService.ts";
import { githubPr, json, PR_URL } from "../support/githubPrHttpHarness.ts";
import { waitUntil } from "../support/wait.ts";
import { type Machine, movedLeadHarness } from "./movedLeadHarness.ts";

const GITHUB_API = "https://api.github.com/";
export const PAST = "2026-01-01T00:00:00.000Z";

type Harness = Awaited<ReturnType<typeof movedLeadHarness>>;

const check = (state: "PENDING" | "SUCCESS") => ({
  commits: {
    nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ context: "ci", state }] } } } }],
  },
  comments: { nodes: [] },
  reviews: { nodes: [] },
});

/** The one pull request these tests watch, answered in place of api.github.com. */
const fakeGithub = () => {
  let state: "PENDING" | "SUCCESS" = "PENDING";
  let gate: Promise<void> | null = null;
  const real = globalThis.fetch;
  const answer = async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (!url.endsWith("/graphql") || !body.includes("statusCheckRollup")) return json([]);
    const reply = json(githubPr(check(state)));
    await gate;

    return reply;
  };
  const spy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: string | URL | Request, init?: RequestInit) =>
        String(input).startsWith(GITHUB_API)
          ? answer(String(input), init)
          : real(input as string, init),
      { preconnect: real.preconnect },
    ),
  );

  return {
    passChecks: () => {
      state = "SUCCESS";
    },
    /** Holds the answers that are already on their way until the returned function runs. */
    hold: () => {
      const held = Promise.withResolvers<void>();
      gate = held.promise;
      return () => {
        gate = null;
        held.resolve();
      };
    },
    stop: () => spy.mockRestore(),
  };
};

export const unavailable = () => new Response(null, { status: 503 });

/** The open steps of the moves that `machine` drives. */
export const openSteps = (machine: Machine) =>
  machine.db.query<{ phase: string }, []>("SELECT phase FROM lead_handoffs").all();

export const taskRow = (machine: Machine, id: string) =>
  machine.db
    .query<
      { enabled: number; next_run_at: string | null; run_count: number; last_error: string | null },
      [string]
    >("SELECT enabled, next_run_at, run_count, last_error FROM scheduled_tasks WHERE id = ?")
    .get(id);

/** Two machines whose schedules and pull request watches run when a test says so. */
export const movedDutiesHarness = async (options: Parameters<typeof movedLeadHarness>[0] = {}) => {
  const github = fakeGithub();
  const schedulers: Array<ScheduledTaskService["Service"]> = [];
  const watchers: Array<PrWatchService["Service"]> = [];
  const makeScheduler = ScheduledTaskService.of;
  const makeWatcher = PrWatchService.of;
  const schedulerSpy = spyOn(ScheduledTaskService, "of").mockImplementation((service) => {
    schedulers.push(service);
    return makeScheduler(service);
  });
  const watcherSpy = spyOn(PrWatchService, "of").mockImplementation((service) => {
    watchers.push(service);
    return makeWatcher(service);
  });

  const t: Harness = await movedLeadHarness(options);
  const running = new Map<
    Machine,
    { schedules: (typeof schedulers)[0]; prs: (typeof watchers)[0] }
  >();
  const started = [t.workstation, t.laptop, ...(t.homeserver ? [t.homeserver] : [])];
  started.forEach((machine, index) =>
    running.set(machine, { schedules: schedulers[index]!, prs: watchers[index]! }),
  );
  const services = (machine: Machine) => running.get(machine)!;

  const tick = (machine: Machine) => Effect.runPromise(services(machine).schedules.tick());
  const poll = (machine: Machine) => Effect.runPromise(services(machine).prs.pollAll());

  const runAll = async () => {
    for (const machine of started) {
      await tick(machine);
      await poll(machine);
    }
  };

  return {
    ...t,
    github,
    tick,
    poll,
    /**
     * Runs both schedulers on every machine until `delivered`, then twice more, so a second
     * delivery would show.
     */
    settle: async (delivered: () => boolean = () => true) => {
      await waitUntil(async () => {
        await runAll();
        return delivered();
      }, 10_000);
      for (let round = 0; round < 2; round++) {
        await Bun.sleep(150);
        await runAll();
      }
      await Bun.sleep(150);
    },
    restart: async (machine: Machine) => {
      await machine.restart();
      running.set(machine, { schedules: schedulers.at(-1)!, prs: watchers.at(-1)! });
    },
    idleLead: async (machine: Machine) => {
      const lead = await t.createLead(machine);
      await waitUntil(() => t.isIdle(machine, lead.id) && t.turnsOn(machine, lead.id).length > 0);
      return lead;
    },
    schedule: async (machine: Machine, lead: { id: string; projectId: string }, input = {}) => {
      const created = await machine.post("/api/schedules", {
        projectId: lead.projectId,
        threadId: lead.id,
        name: "Standup",
        prompt: "Write the standup",
        cronExpression: "0 9 * * *",
        ...input,
      });
      if (created.status !== 201) throw new Error(JSON.stringify(created.body));
      return Schema.decodeUnknownSync(ScheduledTask)(created.body);
    },
    makeDue: (machine: Machine, taskId: string) =>
      machine.db.query("UPDATE scheduled_tasks SET next_run_at = ? WHERE id = ?").run(PAST, taskId),
    watchPr: async (machine: Machine, threadId: string) => {
      const added = await machine.post("/api/pr-watches", { threadId, url: PR_URL });
      if (added.status !== 201) throw new Error(JSON.stringify(added.body));
      return Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(added.body).id;
    },
    moveTo: async (from: Machine, threadId: string, targetEnvironmentId: string | null) => {
      const moved = await t.move(from, threadId, { targetEnvironmentId });
      if (moved.status !== 200) throw new Error(JSON.stringify(moved.body));
    },
    /** Continues at home without the machine that has the lead. */
    takeBack: async (machine: Machine, threadId: string) => {
      const back = await machine.post(`/api/threads/${threadId}/handoff-environment`, {
        targetEnvironmentId: null,
        discardRemoteWork: true,
      });
      if (back.status !== 200) throw new Error(JSON.stringify(back.body));
    },
    /** How many turns on `machine` hold `text` in their prompt. */
    heard: (machine: Machine, threadId: ThreadId | string, text: string) =>
      t.turnsOn(machine, threadId).filter(({ input }) => input.prompt.includes(text)).length,
    [Symbol.asyncDispose]: async () => {
      await t[Symbol.asyncDispose]();
      schedulerSpy.mockRestore();
      watcherSpy.mockRestore();
      github.stop();
    },
  };
};
