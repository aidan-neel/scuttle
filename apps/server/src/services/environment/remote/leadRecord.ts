import type { Database } from "bun:sqlite";
import {
  type CloudProjectId,
  type CloudTurn,
  type EnvironmentBinding,
  EnvironmentHandoff,
  type LeadRecord,
  SYNC_THREADS_MAX_BODY_BYTES,
  type Thread,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { bindingVersion } from "../../../cloud/cloudFleetMaterialize.ts";
import { agentRecord, threadRecord, turnRecords } from "../../../cloud/cloudFleetRecords.ts";
import { readAgentByPrimaryThreadId } from "../../agent/agentStore.ts";

const newestWithin = (turns: ReadonlyArray<CloudTurn>, maxBytes: number) => {
  let bytes = 0;
  const first = turns.findLastIndex((turn) => {
    bytes += Buffer.byteLength(JSON.stringify(turn));
    return bytes > maxBytes;
  });

  return turns.slice(first + 1);
};

/** Higher than any version either record had, so every machine and Connect take the new owner. */
const nextBindingVersion = (db: Database, thread: Thread, agentId: string | undefined) =>
  Math.max(
    bindingVersion(db, "threads", thread.id),
    agentId === undefined ? 0 : bindingVersion(db, "agents", agentId),
  ) + 1;

/** The thread, its newest turns and its agent, versioned as the next owner's. */
export const buildLeadRecord = (
  db: Database,
  thread: Thread,
  cloudProjectId: CloudProjectId | null,
): LeadRecord | null => {
  const agent = readAgentByPrimaryThreadId(db, thread.id);
  const binding = {
    cloudProjectId,
    environment: { id: null, name: null },
    bindingVersion: nextBindingVersion(db, thread, agent?.id),
  };
  const saved = threadRecord(db, thread, { ...binding, agentId: agent?.id ?? null });
  const profile = agent
    ? agentRecord(db, agent, { ...binding, deletedMemories: [], deletedIssues: [] })
    : null;
  if (!saved || (agent && !profile)) return null;

  return {
    thread: saved,
    turns: newestWithin(turnRecords(db, saved), SYNC_THREADS_MAX_BODY_BYTES),
    agent: profile,
  };
};

const decodeHandoff = Schema.decodeUnknownOption(EnvironmentHandoff);

/** "This machine" in the record's history means the source, so it takes the source's name. */
export const relabelHandoffs = (
  record: LeadRecord,
  source: EnvironmentBinding,
  target: string | null,
): LeadRecord => {
  const rename = (binding: EnvironmentBinding | null) => {
    if (binding === null) return source;
    return binding.id === target ? null : binding;
  };
  const handoffs = record.thread.handoffs.flatMap((raw) => {
    const handoff = decodeHandoff(raw);
    if (handoff._tag === "None") return [];
    const { from, to, ...rest } = handoff.value;
    return [{ ...rest, from: rename(from), to: rename(to) }];
  });

  return { ...record, thread: { ...record.thread, handoffs } };
};

/** A thread moved before both machines shared one id comes back under the id it has here. */
export const withThreadId = (record: LeadRecord, thread: Thread, lastSeq: number): LeadRecord => {
  if (record.thread.id === thread.id) return record;

  return {
    agent: null,
    thread: {
      ...record.thread,
      id: thread.id,
      handoffs: record.thread.handoffs.map((handoff) => ({ ...handoff, threadId: thread.id })),
    },
    turns: record.turns.map((turn) => ({
      ...turn,
      threadId: thread.id,
      seq: turn.seq + lastSeq + 1,
    })),
  };
};
