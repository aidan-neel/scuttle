import type { Database } from "bun:sqlite";
import { type EnvironmentBinding, EnvironmentHandoffId, type Thread } from "@scuttle/contracts";
import { bindingVersion } from "../../../cloud/cloudFleetMaterialize.ts";
import { readThreadById } from "../../threadStore.ts";
import { insertEnvironmentHandoff, readLastTurnId } from "../environmentHandoffStore.ts";
import { formatEnvironmentHandoffNote } from "../environmentMovePlan.ts";
import { resumeDuties } from "./leadDuties.ts";
import { readLeadIdentity } from "./leadIdentity.ts";
import { saveHandoffStep } from "./leadHandoffStore.ts";

export interface SyncedLead {
  readonly thread: Thread;
  readonly from: EnvironmentBinding;
  /** Where it worked on that machine. */
  readonly fromCwd: string;
  /** This machine, when Connect knows it. */
  readonly self: EnvironmentBinding | null;
}

/**
 * Continues a lead that Connect gave to this machine from its synced history. Its last machine
 * may be offline, so it lets go and hands over its workers once it answers. Call inside the
 * transaction that saves the lead here.
 */
export const followSyncedLead = (db: Database, lead: SyncedLead): Thread => {
  const { thread, from, fromCwd, self } = lead;
  const identity = readLeadIdentity(db, self);
  const handoffId = EnvironmentHandoffId.make(crypto.randomUUID());
  const synced = [
    `This continues from what ${from.name} last synced. Workers this agent has on ${from.name} may still be running. They aren't finished, and they report here once ${from.name} is connected. Its schedules and pull request watches come along then too.`,
    thread.activeSummary ?? "",
  ].join("\n\n");
  const plan = { from, to: null, fromCwd, toCwd: thread.cwd };
  const summary = formatEnvironmentHandoffNote(plan, {
    summary: synced,
    workers: [],
    queuedCount: 0,
  });

  db.query("UPDATE threads SET active_summary = ? WHERE id = ?").run(summary, thread.id);
  insertEnvironmentHandoff(db, {
    id: handoffId,
    threadId: thread.id,
    afterTurnId: readLastTurnId(db, thread.id),
    from,
    to: null,
    fromCwd,
    toCwd: thread.cwd,
    summary,
    createdAt: new Date().toISOString(),
  });
  const resumed = resumeDuties(db, thread.id, from);
  saveHandoffStep(db, handoffId, thread.id, from, {
    phase: "superseding",
    resumed,
    remoteThreadId: thread.id,
    release: {
      handoffId,
      to: identity.binding,
      origin: identity.origin,
      toThreadId: thread.id,
      toCwd: thread.cwd,
      summary,
      bindingVersion: bindingVersion(db, "threads", thread.id),
      sessionEpoch: null,
      lastTurnId: null,
    },
  });

  return readThreadById(db, thread.id) ?? thread;
};
