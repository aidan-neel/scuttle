import type { Database } from "bun:sqlite";
import { WorkerLimit, type WorkerSettings } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { defaultWorkerLimit } from "../../serverLimits.ts";
import { countActiveDelegations } from "../agent/agentWorkStore.ts";
import type { Pressure } from "./policy.ts";

export const makeWorkerSettings = (
  db: Database,
  automaticLimit: number | null,
  pressure: () => {
    cpu: Pressure;
    memory: Pressure;
    cpuUsed: number | undefined;
  },
) => {
  const defaultMaxWorkers = defaultWorkerLimit();
  const settings = (): WorkerSettings => {
    const row = db
      .query<{ value: string }, []>("SELECT value FROM scuttle_meta WHERE key='workers.limit'")
      .get();
    const maxWorkers = row ? Schema.decodeUnknownSync(WorkerLimit)(Number(row.value)) : null;
    return { maxWorkers, defaultMaxWorkers, automaticLimit };
  };
  const limit = () => settings().maxWorkers ?? automaticLimit;
  const updateSettings = Effect.fn("ResourceWatcherService.updateSettings")(function* (
    value: number | null,
  ) {
    return yield* Effect.sync(() => {
      if (value === null) db.run("DELETE FROM scuttle_meta WHERE key='workers.limit'");
      else
        db.query("INSERT OR REPLACE INTO scuttle_meta (key,value) VALUES ('workers.limit',?)").run(
          String(value),
        );
      return settings();
    });
  });
  const workerContext = () => {
    const { cpu, memory, cpuUsed } = pressure();
    const usage = cpuUsed === undefined ? "" : " (" + Math.round(cpuUsed * 100) + "%)";
    const queued =
      db
        .query<{ n: number }, []>(
          "SELECT count(*) n FROM agent_delegations WHERE status='queued' AND environment_id IS NULL",
        )
        .get()?.n ?? 0;
    return `Workers: ${countActiveDelegations(db)} running, ${queued} queued, limit ${limit() ?? "off"}. Host: CPU ${cpu}${usage}, memory ${memory}.`;
  };
  return { getSettings: () => Effect.sync(settings), updateSettings, limit, workerContext };
};
