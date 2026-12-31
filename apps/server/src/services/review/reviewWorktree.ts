import type { Database } from "bun:sqlite";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readThreadById } from "../threadStore.ts";
import { reviewError } from "./reviewError.ts";

/** The checkout a thread works in. Undefined means the project folder itself. */
export const readReviewWorktree = Effect.fn("Review.readWorktree")(function* (
  db: Database,
  projectId: ProjectId,
  threadId: ThreadId,
) {
  const thread = readThreadById(db, threadId);
  if (thread?.projectId !== projectId || thread.environment !== undefined)
    return yield* reviewError("Choose a local thread from this project.");
  return thread.worktreePath;
});
