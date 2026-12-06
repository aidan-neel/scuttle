import {
  EnvironmentId,
  type LinkedEnvironment,
  type LocalServerState,
  type OsPlatform,
} from "@scuttle/contracts";
import { iso } from "./accounts.ts";

/** An environment is online while its last heartbeat is younger than this. */
export const ONLINE_WINDOW_MS = 90_000;

export interface EnvironmentRow {
  readonly id: string;
  readonly name: string;
  readonly hostname: string;
  readonly os: OsPlatform;
  readonly arch: string;
  readonly scuttle_version: string;
  readonly local_server: LocalServerState;
  readonly last_seen_at: number | null;
  readonly created_at: number;
}

export const ENVIRONMENT_COLUMNS =
  "id, name, hostname, os, arch, scuttle_version, local_server, last_seen_at, created_at";

const isOnline = (lastSeenAt: number | null, now: number): boolean =>
  lastSeenAt !== null && now - lastSeenAt < ONLINE_WINDOW_MS;

export const toLinkedEnvironment = (row: EnvironmentRow, now: number): LinkedEnvironment => ({
  id: EnvironmentId.make(row.id),
  name: row.name,
  hostname: row.hostname,
  os: row.os,
  arch: row.arch,
  scuttleVersion: row.scuttle_version,
  status: isOnline(row.last_seen_at, now) ? "online" : "offline",
  localServer: row.local_server,
  lastSeenAt: row.last_seen_at === null ? null : iso(row.last_seen_at),
  createdAt: iso(row.created_at),
});
