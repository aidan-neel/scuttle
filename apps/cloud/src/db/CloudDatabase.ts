import { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CloudConfig } from "../config.ts";
import { DatabaseError } from "../errors.ts";
import { applyCloudMigrations } from "./migrations.ts";

export class CloudDatabase extends Context.Service<CloudDatabase, { readonly db: Database }>()(
  "scuttle/cloud/CloudDatabase",
) {}

export const tryDb = <A>(operation: string, run: () => A): Effect.Effect<A, DatabaseError> =>
  Effect.try({ try: run, catch: (cause) => new DatabaseError({ operation, cause }) });

const open = (dbPath: string): Database => {
  const isMemory = dbPath === ":memory:";
  if (!isMemory) NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath, { create: true, strict: true });
  db.run("PRAGMA foreign_keys = ON");
  db.run("PRAGMA busy_timeout = 5000");
  if (!isMemory) {
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
  }
  applyCloudMigrations(db);

  return db;
};

export const layer = Layer.effect(
  CloudDatabase,
  Effect.gen(function* () {
    const { dbPath } = yield* CloudConfig;
    const db = yield* Effect.acquireRelease(
      tryDb("open", () => open(dbPath)),
      (instance) => Effect.sync(() => instance.close()),
    );

    return CloudDatabase.of({ db });
  }),
);
