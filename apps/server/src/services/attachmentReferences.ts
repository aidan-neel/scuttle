import type { Database } from "bun:sqlite";
import { parseAssistantAttachments } from "./assistantAttachments.ts";
import { parseThreadAttachments } from "./rowDecoders.ts";

// Columns that can keep an attachment in use: lists of stored ids, and written text that links or paths to the file.
const REFERENCE_COLUMNS = [
  [
    "turns",
    [
      "attachments_json",
      "assistant_attachments_json",
      "user_message",
      "assistant_message",
      "final_report",
    ],
  ],
  ["queued_turns", ["attachments_json", "prompt"]],
  ["agent_issues", ["attachments_json", "description"]],
  ["agent_issue_activities", ["body"]],
  ["agent_delegations", ["brief", "result_summary"]],
  ["agent_delegation_questions", ["question", "context", "answer"]],
  ["design_artboards", ["html", "css", "background"]],
  ["design_tokens", ["value"]],
  ["design_comments", ["body"]],
  ["agent_memories", ["content"]],
  ["agents", ["instructions_md"]],
  ["scheduled_tasks", ["prompt"]],
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Finding the middle of any UUID costs one search of the text, however many ids are wanted.
// Matched in JavaScript because SQLite's LIKE and GLOB stop reading at a NUL byte.
const UUID_MIDDLE = /-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-/gi;
const ROWS_PER_SLICE = 64;
const WRITES = "attachment_scan_writes";

export const listProjectIssueAttachmentIds = (
  db: Database,
  projectId: string,
): ReadonlyArray<string> =>
  db
    .query<{ readonly id: string }, [string]>(
      `SELECT json_extract(entry.value, '$.id') AS id
       FROM agent_issues i
       JOIN agents a ON a.id = i.agent_id, json_each(i.attachments_json) entry
       WHERE a.project_id = ? AND i.attachments_json IS NOT NULL`,
    )
    .all(projectId)
    .map((row) => row.id);

interface ThreadImageRow {
  readonly attachments_json: string | null;
  readonly assistant_attachments_json: string | null;
  readonly assistant_message: string | null;
  readonly final_report: string | null;
}

// Only links the server wrote into replies count, so a user can't mark an unsent upload by pasting it.
const ATTACHMENT_LINK = /\/api\/attachments\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/gi;

/** The images the turns and queued messages of these threads sent, or their replies show. */
export const listThreadAttachmentIds = (
  db: Database,
  threadIds: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const rows = db.query<ThreadImageRow, [string]>(
    `SELECT attachments_json, assistant_attachments_json, assistant_message, final_report
     FROM turns WHERE thread_id = ?1
     UNION ALL
     SELECT attachments_json, NULL, NULL, NULL FROM queued_turns WHERE thread_id = ?1`,
  );
  const ids = new Set<string>();
  for (const row of threadIds.flatMap((threadId) => rows.all(threadId))) {
    for (const { id } of parseThreadAttachments(row.attachments_json)) if (id) ids.add(id);
    for (const { id } of parseAssistantAttachments(row.assistant_attachments_json)) ids.add(id);
    const replies = [row.assistant_message, row.final_report].join("\n");
    for (const [, id] of replies.matchAll(ATTACHMENT_LINK)) ids.add(id!.toLowerCase());
  }
  return [...ids];
};

const selectRows = ([table, columns]: (typeof REFERENCE_COLUMNS)[number], where: string) =>
  `SELECT rowid, ${columns.map((column) => `CAST(${column} AS TEXT)`).join(", ")}
   FROM main.${table} WHERE ${where}`;

const dropReferenced = (
  unreferenced: Set<string>,
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): void => {
  for (const row of rows) {
    for (const text of row) {
      if (typeof text !== "string") continue;
      UUID_MIDDLE.lastIndex = 0;
      for (let match = UUID_MIDDLE.exec(text); match; match = UUID_MIDDLE.exec(text)) {
        const start = Math.max(0, match.index - 8);
        unreferenced.delete(text.slice(start, match.index + 28).toLowerCase());
      }
    }
  }
};

// Not setImmediate: Bun can leave a promise resolved there pending until some timer fires
// (oven-sh/bun#46558), so each slice could wait seconds.
const nextEventLoopTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// Paging by rowid stays complete across yields only while nothing renumbers rows (VACUUM).
const scanTables = async (db: Database, unreferenced: Set<string>): Promise<void> => {
  for (const source of REFERENCE_COLUMNS) {
    const page = db.query(
      `${selectRows(source, "rowid > ?1")} ORDER BY rowid LIMIT ${ROWS_PER_SLICE}`,
    );
    let after = Number.MIN_SAFE_INTEGER;
    while (unreferenced.size > 0) {
      const rows = page.values(after);
      dropReferenced(unreferenced, rows);
      await nextEventLoopTurn();
      if (rows.length < ROWS_PER_SLICE) break;
      after = Number(rows.at(-1)![0]);
    }
  }
};

const watchWrites = (db: Database) => {
  const hooks = REFERENCE_COLUMNS.flatMap(([table, columns], source) =>
    ["INSERT", `UPDATE OF ${columns.join(", ")}`].map((event, kind) => ({
      name: `${WRITES}_${table}_${kind}`,
      // No unique constraint: a writer's own conflict clause would override one declared here.
      body: `AFTER ${event} ON main.${table}
        BEGIN INSERT INTO ${WRITES} VALUES (${source}, NEW.rowid); END`,
    })),
  );
  db.transaction(() => {
    db.run(`CREATE TEMP TABLE IF NOT EXISTS ${WRITES} (source INTEGER, written INTEGER)`);
    db.run(`DELETE FROM temp.${WRITES}`);
    for (const hook of hooks) db.run(`CREATE TEMP TRIGGER IF NOT EXISTS ${hook.name} ${hook.body}`);
  })();
  return {
    dropReferencedByWrites: (unreferenced: Set<string>) => {
      REFERENCE_COLUMNS.forEach((source, index) => {
        const written = `rowid IN (SELECT written FROM temp.${WRITES} WHERE source = ${index})`;
        dropReferenced(unreferenced, db.query(selectRows(source, written)).values());
      });
      db.run(`DELETE FROM temp.${WRITES}`);
    },
    stop: () =>
      db.transaction(() => {
        for (const hook of hooks) db.run(`DROP TRIGGER temp.${hook.name}`);
        db.run(`DELETE FROM temp.${WRITES}`);
      })(),
  };
};

interface ReferenceCheck {
  readonly ids: ReadonlyArray<string>;
  /** Runs inside the transaction and returns what settles the caller once it commits. */
  readonly decide: (unreferenced: ReadonlySet<string>) => () => void;
  readonly fail: (cause: unknown) => void;
}

// Changes only when another connection commits, which the write hooks cannot see.
const dataVersion = (db: Database) =>
  db.query<{ readonly data_version: number }, []>("PRAGMA data_version").get()!.data_version;

const checkTogether = async (db: Database, checks: ReadonlyArray<ReferenceCheck>) => {
  const version = dataVersion(db);
  const writes = watchWrites(db);
  try {
    const unreferenced = new Set(
      checks.flatMap((check) => check.ids).filter((id) => UUID.test(id)),
    );
    await scanTables(db, unreferenced);
    for (const check of checks) {
      // The write lock keeps other connections from committing between this last look and `use`.
      let settle: () => void;
      try {
        settle = db
          .transaction(() => {
            writes.dropReferencedByWrites(unreferenced);
            if (dataVersion(db) !== version) unreferenced.clear();
            return check.decide(new Set(check.ids.filter((id) => unreferenced.has(id))));
          })
          .immediate();
      } catch (cause) {
        check.fail(cause);
        continue;
      }
      settle();
    }
  } finally {
    writes.stop();
  }
};

const queues = new WeakMap<Database, Array<ReferenceCheck>>();

const drain = async (db: Database, queue: Array<ReferenceCheck>) => {
  while (queue.length > 0) {
    await nextEventLoopTurn();
    const checks = queue.splice(0);
    await checkTogether(db, checks).catch((cause: unknown) => {
      for (const check of checks) check.fail(cause);
    });
  }
  queues.delete(db);
};

/**
 * Calls `use` with the ids that nothing references, without blocking the event loop for the whole
 * search. The answer holds only while `use` runs, so `use` must do all its writes synchronously.
 * `use` runs in a transaction that rolls back if it throws, and the promise settles after the
 * commit, so effects outside the database belong after the await.
 */
export const withUnreferencedAttachments = <A>(
  db: Database,
  ids: ReadonlyArray<string>,
  use: (unreferenced: ReadonlySet<string>) => A,
): Promise<A> =>
  new Promise((resolve, reject) => {
    const check: ReferenceCheck = {
      ids: ids.map((id) => id.trim().toLowerCase()),
      decide: (unreferenced) => {
        const value = use(unreferenced);
        return () => resolve(value);
      },
      fail: reject,
    };
    if (check.ids.length === 0) return db.transaction(check.decide)(new Set())();
    const queue = queues.get(db);
    if (queue) {
      queue.push(check);
      return;
    }
    const started = [check];
    queues.set(db, started);
    void drain(db, started);
  });
