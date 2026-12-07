import { EnvironmentId, type EnvironmentBinding } from "@scuttle/contracts";

export interface EnvironmentColumns {
  readonly environment_id?: string | null;
  readonly environment_name?: string | null;
}

export const readEnvironmentBinding = (row: EnvironmentColumns): EnvironmentBinding | null =>
  row.environment_id
    ? {
        id: EnvironmentId.make(row.environment_id),
        name: row.environment_name || row.environment_id,
      }
    : null;
