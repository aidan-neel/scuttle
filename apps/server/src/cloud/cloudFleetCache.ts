import type { Database } from "bun:sqlite";
import {
  CloudAgent,
  CloudThread,
  type CloudThreadsQuery,
  type EnvironmentBinding,
  EnvironmentId,
  type ServerPushEvent,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { safeJsonParse } from "../services/rowDecoders.ts";

type Profile = CloudAgent | CloudThread;

/** Deletions an account may not have heard about, kept while another account is signed in. */
const UnsentDeletions = Schema.Struct({
  agents: Schema.Array(CloudAgent),
  threads: Schema.Array(CloudThread),
});
const decodeUnsentDeletions = Schema.decodeUnknownOption(UnsentDeletions);
const unsentDeletionsKey = (owner: string) => `cloud_fleet_unsent_deletions:${owner}`;

const holdsDeletion = (agent: CloudAgent) =>
  [agent, ...agent.memories, ...agent.issues].some((record) => record.deletedAt !== null);

/** Where a synced conversation was before it moved. */
export interface SyncedPlace extends EnvironmentBinding {
  readonly cwd: string | null;
}

const keepDeletions = <
  A extends { readonly id: string; readonly deletedAt: string | null; readonly updatedAt: string },
>(
  incoming: readonly A[],
  cached: readonly A[],
) => {
  const deleted = new Map(cached.filter((item) => item.deletedAt).map((item) => [item.id, item]));

  return incoming.map((item) => {
    const prior = deleted.get(item.id);

    return prior && Date.parse(prior.updatedAt) >= Date.parse(item.updatedAt) ? prior : item;
  });
};

const merge = (item: Profile, previous: Profile | undefined): Profile => {
  if (!previous || previous.bindingVersion !== item.bindingVersion) return item;
  if (previous.deletedAt && Date.parse(previous.updatedAt) >= Date.parse(item.updatedAt))
    return previous;
  if (!("memories" in item) || !("memories" in previous)) return item;

  return {
    ...item,
    memories: keepDeletions(item.memories, previous.memories),
    issues: keepDeletions(item.issues, previous.issues),
  };
};

const collection = <A extends Profile>(
  db: Database,
  kind: "agent" | "thread",
  schema: Schema.Decoder<A>,
  onMoved?: (previous: A) => void,
) => {
  const table = `cloud_${kind}s_cache`;
  const key = `${kind}_id`;
  const decode = Schema.decodeUnknownOption(schema);
  const put = db.query(
    `INSERT OR REPLACE INTO ${table} (${key},payload_json,updated_at) VALUES (?,?,?)`,
  );
  const byId = db.query<{ payload_json: string }, [string]>(
    `SELECT payload_json FROM ${table} WHERE ${key}=?`,
  );
  const all = db.query<{ payload_json: string }, []>(
    `SELECT payload_json FROM ${table} ORDER BY updated_at DESC, ${key}`,
  );
  const read = (row: { payload_json: string }) => {
    const value = decode(safeJsonParse(row.payload_json));

    return value._tag === "Some" ? value.value : undefined;
  };
  const get = (id: string) => {
    const row = byId.get(id);

    return row ? read(row) : undefined;
  };
  const rows = () =>
    all
      .all()
      .map(read)
      .filter((value) => value !== undefined);

  const save = db.transaction((items: readonly A[], syncedAt?: string, replace = false) => {
    if (replace) {
      const ids = JSON.stringify(items.map((item) => item.id));
      db.query(`DELETE FROM ${table} WHERE ${key} NOT IN (SELECT value FROM json_each(?))`).run(
        ids,
      );
    }

    for (const item of items) {
      const previous = get(item.id);
      if (previous && previous.environmentId !== item.environmentId) onMoved?.(previous);
      const value = merge(item, previous);
      put.run(item.id, JSON.stringify(value), value.updatedAt);
    }

    if (syncedAt)
      db.query("INSERT OR REPLACE INTO scuttle_meta (key,value) VALUES (?,?)").run(table, syncedAt);
  });

  const syncedAt = () =>
    db.query<{ value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key=?").get(table)
      ?.value ?? new Date(0).toISOString();

  return { rows, save, syncedAt, get };
};

export const makeFleetCache = (db: Database) => {
  const agents = collection(db, "agent", CloudAgent);
  const lastPlaces = new Map<string, SyncedPlace>();
  const threads = collection(db, "thread", CloudThread, (previous) => {
    const { environmentId, environmentName, cwd } = previous;
    if (environmentId === null) lastPlaces.delete(previous.id);
    else {
      const id = EnvironmentId.make(environmentId);
      lastPlaces.set(previous.id, { id, name: environmentName ?? environmentId, cwd });
    }
  });
  const lastPlace = (threadId: string) => lastPlaces.get(threadId) ?? null;

  const setAsideDeletions = (owner: string) => {
    const unsent = {
      agents: agents.rows().filter(holdsDeletion),
      threads: threads.rows().filter((thread) => thread.deletedAt !== null),
    };
    if (unsent.agents.length === 0 && unsent.threads.length === 0) return;

    db.query("INSERT OR REPLACE INTO scuttle_meta (key,value) VALUES (?,?)").run(
      unsentDeletionsKey(owner),
      JSON.stringify(unsent),
    );
  };

  const takeBackDeletions = (owner: string) => {
    const row = db
      .query<{ value: string }, [string]>("DELETE FROM scuttle_meta WHERE key=? RETURNING value")
      .get(unsentDeletionsKey(owner));
    if (!row) return;
    const unsent = decodeUnsentDeletions(safeJsonParse(row.value));
    if (unsent._tag === "None") return;

    agents.save(unsent.value.agents);
    threads.save(unsent.value.threads);
  };

  const useAccount = db.transaction((issuer: string, userId: string) => {
    const owner = JSON.stringify([issuer, userId]);
    const previous = db
      .query<{ value: string }, []>("SELECT value FROM scuttle_meta WHERE key='cloud_fleet_owner'")
      .get();
    if (previous?.value === owner) return;

    if (previous) setAsideDeletions(previous.value);
    db.run(
      "DELETE FROM cloud_agents_cache; DELETE FROM cloud_threads_cache; DELETE FROM scuttle_meta WHERE key IN ('cloud_agents_cache','cloud_threads_cache')",
    );
    db.query("INSERT OR REPLACE INTO scuttle_meta (key,value) VALUES ('cloud_fleet_owner',?)").run(
      owner,
    );
    takeBackDeletions(owner);
  });

  const listAgents = () => ({
    agents: agents.rows().filter((a) => !a.deletedAt),
    syncedAt: agents.syncedAt(),
  });

  const listThreads = (query: CloudThreadsQuery = {}) => ({
    threads: threads
      .rows()
      .filter(
        (t) =>
          (!t.deletedAt || query.includeDeleted) &&
          (!query.environmentId || t.environmentId === query.environmentId) &&
          (!query.since || Date.parse(t.updatedAt) > Date.parse(query.since)),
      )
      .slice(0, query.limit),
    syncedAt: threads.syncedAt(),
  });

  const recordDeletion = (event: ServerPushEvent, at: string) => {
    const stamp = { updatedAt: at, deletedAt: at };
    if (event.kind === "thread.deleted") {
      const thread = threads.get(event.threadId);
      if (thread) threads.save([{ ...thread, ...stamp }]);
      return;
    }
    if (
      event.kind !== "agent.deleted" &&
      event.kind !== "agent.memory.deleted" &&
      event.kind !== "agent.issue.deleted"
    )
      return;

    const agent = agents.get(event.agentId);
    if (!agent) return;

    switch (event.kind) {
      case "agent.deleted":
        agents.save([{ ...agent, ...stamp }]);
        break;
      case "agent.memory.deleted":
        agents.save([
          {
            ...agent,
            memories: agent.memories.map((m) => (m.id === event.memoryId ? { ...m, ...stamp } : m)),
          },
        ]);
        break;
      case "agent.issue.deleted":
        agents.save([
          {
            ...agent,
            issues: agent.issues.map((i) => (i.id === event.issueId ? { ...i, ...stamp } : i)),
          },
        ]);
    }
  };

  return { useAccount, agents, threads, lastPlace, listAgents, listThreads, recordDeletion };
};

export type FleetCache = ReturnType<typeof makeFleetCache>;
