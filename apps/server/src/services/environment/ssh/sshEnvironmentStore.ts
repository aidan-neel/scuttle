import type { Database } from "bun:sqlite";
import {
  EnvironmentId,
  type LinkedEnvironment,
  OsPlatform,
  type SshEnvironment,
  type SshEnvironmentState,
  SshHostInput,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const SETTINGS_KEY = "environments.ssh";

/** What a host reported about itself the last time ssh reached it. */
export const RemoteHostFacts = Schema.Struct({
  hostname: Schema.String,
  os: OsPlatform,
  arch: Schema.String,
  scuttleVersion: Schema.String,
});
export type RemoteHostFacts = typeof RemoteHostFacts.Type;

export const SshEnvironmentRecord = Schema.Struct({
  id: EnvironmentId,
  ssh: SshHostInput,
  host: RemoteHostFacts,
  createdAt: Schema.String,
  lastSeenAt: Schema.String,
});
export type SshEnvironmentRecord = typeof SshEnvironmentRecord.Type;

const Records = Schema.fromJsonString(Schema.Array(SshEnvironmentRecord));
const decodeRecords = Schema.decodeUnknownOption(Records);
const encodeRecords = Schema.encodeSync(Records);

export const readSshEnvironments = (db: Database): ReadonlyArray<SshEnvironmentRecord> => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(SETTINGS_KEY);
  const decoded = decodeRecords(row?.value);

  return decoded._tag === "Some" ? decoded.value : [];
};

const write = (db: Database, records: ReadonlyArray<SshEnvironmentRecord>) =>
  db
    .prepare(
      "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(SETTINGS_KEY, encodeRecords(records));

/** Replaces the record with the same id in place, or adds it at the end. */
export const saveSshEnvironment = (db: Database, record: SshEnvironmentRecord) => {
  const records = readSshEnvironments(db);
  const known = records.some((entry) => entry.id === record.id);
  write(
    db,
    known
      ? records.map((entry) => (entry.id === record.id ? record : entry))
      : [...records, record],
  );
};

export const deleteSshEnvironment = (db: Database, id: EnvironmentId) =>
  write(
    db,
    readSshEnvironments(db).filter((entry) => entry.id !== id),
  );

export const toLinkedEnvironment = (
  record: SshEnvironmentRecord,
  state: SshEnvironmentState,
): LinkedEnvironment => ({
  id: record.id,
  name: record.ssh.label,
  ...record.host,
  status: state.kind === "connected" ? "online" : "offline",
  localServer: state.kind === "connected" ? "up" : "unknown",
  lastSeenAt: record.lastSeenAt,
  createdAt: record.createdAt,
});

export const toSshEnvironment = (
  record: SshEnvironmentRecord,
  state: SshEnvironmentState,
): SshEnvironment => ({
  environment: toLinkedEnvironment(record, state),
  ssh: record.ssh,
  state,
});
