import type { Database } from "bun:sqlite";
import { hostname } from "node:os";
import {
  type EnvironmentBinding,
  EnvironmentId,
  LINK_ENVIRONMENT_ID_PREFIX,
} from "@scuttle/contracts";

const LINK_ID_KEY = "lead_link_id";
/** What a machine without a Connect id is called by the peers it calls directly. */
export const UNNAMED_ORIGIN = "remote";

export interface LeadIdentity {
  /** How a lead that moves away refers to this machine. */
  readonly binding: EnvironmentBinding;
  /** Every id a moved lead may know this machine by. */
  readonly aliases: ReadonlyArray<EnvironmentId>;
  /** The origin this machine's own requests carry. */
  readonly origin: string;
}

const readLinkId = (db: Database): EnvironmentId => {
  db.query("INSERT OR IGNORE INTO scuttle_meta (key, value) VALUES (?, ?)").run(
    LINK_ID_KEY,
    `${LINK_ENVIRONMENT_ID_PREFIX}${crypto.randomUUID()}`,
  );
  const row = db
    .query<{ value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(LINK_ID_KEY);

  return EnvironmentId.make(row?.value ?? "");
};

export const readLeadIdentity = (db: Database, self: EnvironmentBinding | null): LeadIdentity => {
  const linkId = readLinkId(db);
  if (self) return { binding: self, aliases: [self.id, linkId], origin: self.id };

  const name = hostname().slice(0, 100) || "The previous machine";
  return { binding: { id: linkId, name }, aliases: [linkId], origin: UNNAMED_ORIGIN };
};
