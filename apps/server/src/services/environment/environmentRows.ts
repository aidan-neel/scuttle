import {
  EnvironmentId,
  type EnvironmentBinding,
  type PendingEnvironmentMove,
} from "@scuttle/contracts";

export interface EnvironmentColumns {
  readonly environment_id?: string | null;
  readonly environment_name?: string | null;
}

export interface PendingEnvironmentColumns {
  readonly pending_environment_at?: string | null;
  readonly pending_environment_id?: string | null;
  readonly pending_environment_name?: string | null;
}

export const readEnvironmentBinding = (row: EnvironmentColumns): EnvironmentBinding | null =>
  row.environment_id
    ? {
        id: EnvironmentId.make(row.environment_id),
        name: row.environment_name || row.environment_id,
      }
    : null;

export const readPendingEnvironmentMove = (
  row: PendingEnvironmentColumns,
): PendingEnvironmentMove | null =>
  row.pending_environment_at
    ? {
        to: readEnvironmentBinding({
          environment_id: row.pending_environment_id ?? null,
          environment_name: row.pending_environment_name ?? null,
        }),
        queuedAt: row.pending_environment_at,
      }
    : null;
