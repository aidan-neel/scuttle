import type { Database } from "bun:sqlite";
import type { ThreadId } from "@scuttle/shared/ids";
import { retryWhileBusy } from "../persistence/sqliteBusy.ts";
import { ABORTED_RUN_WAIT_MS } from "../providers/processTermination.ts";
import {
  endLeftoverTree,
  isSameProcess,
  type OnProviderStarted,
  type ProcessIdentity,
  processStartTime,
  type ProviderTree,
} from "../providers/providerTree.ts";

const WRITE_RETRY = { attempts: 5, delayMs: 200 };

const liveTrees = new Map<ThreadId, Set<ProviderTree>>();

let ownIdentity: Promise<ProcessIdentity | null> | undefined;

const serverIdentity = () =>
  (ownIdentity ??= processStartTime(process.pid).then((startedAt) =>
    startedAt === null ? null : { pid: process.pid, startedAt },
  ));

const warn = (message: string, error: unknown) =>
  console.warn(`[scuttle] ${message}: ${error instanceof Error ? error.message : String(error)}`);

const recordProcess = async (
  db: Database,
  threadId: ThreadId,
  { pid }: ProviderTree,
): Promise<ProcessIdentity | null> => {
  const [server, startedAt] = await Promise.all([serverIdentity(), processStartTime(pid)]);
  if (server === null || startedAt === null) return null;

  await retryWhileBusy(
    () =>
      db
        .query(
          `INSERT OR REPLACE INTO provider_processes
             (pid, started_at, thread_id, server_pid, server_started_at) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(pid, startedAt, threadId, server.pid, server.startedAt),
    WRITE_RETRY,
  );
  return { pid, startedAt };
};

const forgetProcess = (db: Database, { pid, startedAt }: ProcessIdentity) =>
  retryWhileBusy(
    () =>
      db
        .query("DELETE FROM provider_processes WHERE pid = ? AND started_at = ?")
        .run(pid, startedAt),
    WRITE_RETRY,
  );

/** Remembers the provider processes a thread's turn starts, here and for the next server. */
export const trackSessionProcess =
  (db: Database, threadId: ThreadId): OnProviderStarted =>
  (tree) => {
    const trees = liveTrees.get(threadId) ?? new Set();
    liveTrees.set(threadId, trees.add(tree));
    const recorded = recordProcess(db, threadId, tree).catch((error: unknown) => {
      warn(`Could not record provider process ${tree.pid}`, error);
      return null;
    });

    void tree.ended.then(async () => {
      trees.delete(tree);
      if (trees.size === 0 && liveTrees.get(threadId) === trees) liveTrees.delete(threadId);
      const identity = await recorded;
      if (identity === null) return;
      await forgetProcess(db, identity).catch(() => {
        // Shutdown closes the database first. The next start drops the rows of ended processes.
      });
    });
  };

interface RecordedProcess {
  readonly pid: number;
  readonly started_at: number;
  readonly thread_id: string;
  readonly server_pid: number;
  readonly server_started_at: number;
}

const belongsToRunningServer = async (row: RecordedProcess): Promise<boolean> => {
  if (row.server_pid !== process.pid) {
    return isSameProcess({ pid: row.server_pid, startedAt: row.server_started_at });
  }
  return [...liveTrees.values()].some((trees) => [...trees].some(({ pid }) => pid === row.pid));
};

/** Ends one recorded process unless a running server still owns it. False when it would not end. */
const endRecorded = async (db: Database, row: RecordedProcess): Promise<boolean> => {
  if (await belongsToRunningServer(row)) return true;
  const identity = { pid: row.pid, startedAt: row.started_at };
  if (!(await endLeftoverTree(identity))) return false;

  await forgetProcess(db, identity);
  return true;
};

/** Ends provider processes an earlier server left running, before any session resumes. */
export const endLeftoverProcesses = async (db: Database): Promise<void> => {
  const rows = db.query<RecordedProcess, []>("SELECT * FROM provider_processes").all();
  await Promise.all(
    rows.map(async (row) => {
      const ended = await endRecorded(db, row).catch((error: unknown) => {
        warn(`Could not check leftover provider process ${row.pid}`, error);
        return true;
      });
      if (!ended) console.warn(`[scuttle] Leftover provider process ${row.pid} did not end.`);
    }),
  );
};

/** Ends what earlier servers left running for these threads. False unless all of it is gone. */
export const endEarlierProcesses = async (
  db: Database,
  threadIds: ReadonlyArray<string>,
): Promise<boolean> => {
  const rows = db
    .query<RecordedProcess, []>("SELECT * FROM provider_processes")
    .all()
    .filter((row) => threadIds.includes(row.thread_id));
  const ended = await Promise.all(
    rows.map(async (row) => {
      if (await belongsToRunningServer(row)) return row.server_pid === process.pid;
      return endRecorded(db, row);
    }),
  );
  return !ended.includes(false);
};

/** Waits until nothing from the thread's earlier turns runs, so two copies never share a folder. */
export const endSessionProcesses = async (db: Database, threadId: ThreadId): Promise<void> => {
  const stopped = await Promise.all(
    [...(liveTrees.get(threadId) ?? [])].map(async (tree) => {
      // A provider that just finished its turn is about to exit and let go of what it detached.
      await Promise.race([tree.ended, Bun.sleep(ABORTED_RUN_WAIT_MS)]);
      return tree.stop();
    }),
  );
  const rows = db
    .query<RecordedProcess, [string]>("SELECT * FROM provider_processes WHERE thread_id = ?")
    .all(threadId);
  const ended = await Promise.all(rows.map((row) => endRecorded(db, row)));
  if ([...stopped, ...ended].includes(false)) {
    throw new Error(
      "The agent process from this thread's last turn is still running, so a new turn cannot start. End that process, then send the message again.",
    );
  }
};
