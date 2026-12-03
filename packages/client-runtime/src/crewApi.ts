import { CrewApproval } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { lazyDecode, requestJsonSync } from "./httpHelpers.ts";

const decodeCrewApprovals = lazyDecode(Schema.Array(CrewApproval));

export interface ScuttleCrewApi {
  /** Pending approvals of every active worker under a thread, oldest first. */
  readonly listCrewApprovals: (threadId: string) => Promise<ReadonlyArray<CrewApproval>>;
}

export const createScuttleCrewApi = (baseUrl?: string): ScuttleCrewApi => ({
  listCrewApprovals: (threadId) =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        `/api/threads/${encodeURIComponent(threadId)}/crew-approvals`,
        undefined,
        decodeCrewApprovals,
      ),
    ),
});
