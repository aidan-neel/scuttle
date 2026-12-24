import type { Database } from "bun:sqlite";
import { DevServerId, ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { DevServerOwners, DevServerSpec, ServerRecord } from "./devServerRecord.ts";

const SpecJson = Schema.fromJsonString(
  Schema.Struct({
    projectId: Schema.NullOr(ProjectId),
    threadId: Schema.NullOr(ThreadId),
    name: Schema.String,
    command: Schema.String,
    cwd: Schema.String,
    env: Schema.Record(Schema.String, Schema.String),
    requestedPort: Schema.NullOr(Schema.Number),
  }),
);
const OwnersJson = Schema.fromJsonString(
  Schema.Array(Schema.Tuple([Schema.NullOr(ThreadId), Schema.String])),
);

const decodeSpec = Schema.decodeUnknownOption(SpecJson);
const decodeOwners = Schema.decodeUnknownOption(OwnersJson);
const encodeSpec = Schema.encodeSync(SpecJson);
const encodeOwners = Schema.encodeSync(OwnersJson);

export interface SavedDevServer {
  readonly id: DevServerId;
  readonly spec: DevServerSpec;
  readonly owners: DevServerOwners;
  readonly lastPort: number | null;
}

/** The managed servers that should be up. A row outlives Scuttle; stopping a server deletes it. */
export interface DevServerStore {
  readonly save: (record: ServerRecord) => void;
  readonly remove: (id: DevServerId) => void;
  readonly list: () => ReadonlyArray<SavedDevServer>;
}

interface DevServerRow {
  readonly id: string;
  readonly spec_json: string;
  readonly owners_json: string;
  readonly last_port: number | null;
}

export const makeDevServerStore = (db: Database): DevServerStore => {
  const remove = (id: DevServerId) => {
    db.query("DELETE FROM dev_servers WHERE id = ?").run(id);
  };

  return {
    save: (record) => {
      db.query(
        `INSERT INTO dev_servers (id, spec_json, owners_json, last_port) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET owners_json = excluded.owners_json, last_port = excluded.last_port`,
      ).run(
        record.id,
        encodeSpec({
          projectId: record.projectId,
          threadId: record.threadId,
          name: record.name,
          command: record.command,
          cwd: record.cwd,
          env: record.env,
          requestedPort: record.requestedPort,
        }),
        encodeOwners([...record.owners]),
        record.lastPort,
      );
    },
    remove,
    list: () =>
      db
        .query<DevServerRow, []>(
          "SELECT id, spec_json, owners_json, last_port FROM dev_servers ORDER BY rowid",
        )
        .all()
        .flatMap((row) => {
          const id = DevServerId.make(row.id);
          const spec = decodeSpec(row.spec_json);
          const owners = decodeOwners(row.owners_json);
          if (Option.isNone(spec) || Option.isNone(owners)) {
            remove(id);
            return [];
          }
          return [{ id, spec: spec.value, owners: new Map(owners.value), lastPort: row.last_port }];
        }),
  };
};
