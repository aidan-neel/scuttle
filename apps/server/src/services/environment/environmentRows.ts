import {
  EnvironmentId,
  type EnvironmentBinding,
  type PendingEnvironmentMove,
} from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";

export interface EnvironmentColumns {
  readonly environment_id?: string | null;
  readonly environment_name?: string | null;
}

export interface PendingEnvironmentColumns {
  readonly pending_environment_at?: string | null;
  readonly pending_environment_id?: string | null;
  readonly pending_environment_name?: string | null;
  readonly pending_environment_cwd?: string | null;
  readonly pending_environment_project_id?: string | null;
  readonly pending_environment_failure?: string | null;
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
        ...(row.pending_environment_cwd ? { targetCwd: row.pending_environment_cwd } : {}),
        ...(row.pending_environment_failure ? { failure: row.pending_environment_failure } : {}),
        ...(row.pending_environment_project_id
          ? { targetProjectId: ProjectId.make(row.pending_environment_project_id) }
          : {}),
      }
    : null;
