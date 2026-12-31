import { WorktreeSlot } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { lazyDecode, requestJsonSync } from "./httpHelpers.ts";

const decodeSlots = lazyDecode(Schema.Array(WorktreeSlot));

export const readWorktreeSlots = (
  projectId: string,
  baseUrl?: string,
): Promise<ReadonlyArray<WorktreeSlot>> =>
  Effect.runPromise(
    requestJsonSync(
      baseUrl,
      `/api/projects/${encodeURIComponent(projectId)}/worktrees/slots`,
      undefined,
      decodeSlots,
    ),
  );
