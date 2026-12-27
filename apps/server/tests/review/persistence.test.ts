import { Database } from "bun:sqlite";
import { expect, it } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { schemaIsCurrent } from "../../src/persistence/bootSchema.ts";
import { makeSeenStore } from "../../src/services/review/reviewStore.ts";

it("upgrades databases with a current pre-review schema cookie and preserves dedup records", () => {
  const db = new Database(":memory:");
  try {
    db.run("PRAGMA foreign_keys=ON");
    applyScuttleMigrations(db);
    const names = [
      "auto_review_seen",
      "review_messages",
      "review_findings",
      "review_settings",
      "reviews",
    ];
    for (const table of names) db.run(`DROP TABLE ${table}`);
    db.run(
      "UPDATE scuttle_meta SET value=(SELECT schema_version FROM pragma_schema_version) WHERE key='schema_cookie'",
    );
    expect(schemaIsCurrent(db)).toBeTrue();
    applyScuttleMigrations(db);
    for (const table of names) expect(db.query(`SELECT * FROM ${table}`).all()).toEqual([]);
    const id = ProjectId.make("project");
    db.run(
      "INSERT INTO projects(id,name,path,created_at,updated_at) VALUES(?,'Demo','/repo','now','now')",
      [id],
    );
    const { record, seen } = makeSeenStore(db);
    record(id, ["event"]);
    expect(applyScuttleMigrations(db)).toBeFalse();
    expect(seen(id, "event")).toBeTrue();
    db.run("DELETE FROM projects WHERE id=?", [id]);
    expect(seen(id, "event")).toBeFalse();
  } finally {
    db.close();
  }
});
