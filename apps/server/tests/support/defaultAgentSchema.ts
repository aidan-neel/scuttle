import type { Database } from "bun:sqlite";

const LAST_VERSION_WITH_A_DEFAULT_AGENT = 19;

/** Puts a database back on the schema that marked one built-in agent with `is_default`. */
export const rewindToDefaultAgentSchema = (db: Database, defaultAgentId: string): void => {
  db.run("ALTER TABLE agents DROP COLUMN kind");
  db.run("ALTER TABLE agents ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0");
  db.run("CREATE UNIQUE INDEX idx_agents_default ON agents(is_default) WHERE is_default = 1");
  db.query("UPDATE agents SET is_default = 1 WHERE id = ?").run(defaultAgentId);
  db.run(`PRAGMA user_version = ${LAST_VERSION_WITH_A_DEFAULT_AGENT}`);
};
