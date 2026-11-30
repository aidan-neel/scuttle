import type { Database } from "bun:sqlite";

/** Makes SQLite reject writes of these thread statuses until the returned function is called. */
export const failStatusWrites = (
  db: Database,
  ...kinds: ReadonlyArray<"running" | "error">
): (() => void) => {
  db.exec(
    `CREATE TRIGGER fail_status BEFORE UPDATE OF status_json ON threads
     WHEN json_extract(NEW.status_json, '$.kind') IN (${kinds.map((kind) => `'${kind}'`).join(", ")})
     BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END`,
  );
  return () => db.exec("DROP TRIGGER fail_status");
};
