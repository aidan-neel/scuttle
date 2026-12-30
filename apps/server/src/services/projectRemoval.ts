import type { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as AgentService from "./AgentService.ts";
import { listAgents } from "./agent/agentStore.ts";
import { listProjectIssueAttachmentIds } from "./attachmentReferences.ts";
import { pruneAttachments } from "./AttachmentService.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ThreadService from "./ThreadService.ts";

export const removeProjectCascade = Effect.fn("projectRemoval.removeProjectCascade")(function* (
  projectId: ProjectId,
) {
  const { db } = yield* Sqlite.SqliteDatabase;
  const projects = yield* ProjectService.ProjectService;
  const agents = yield* AgentService.AgentService;
  const threads = yield* ThreadService.ThreadService;
  const project = yield* projects.get(projectId);
  const issueImageIds = listProjectIssueAttachmentIds(db, project.id);

  for (const agent of listAgents(db).filter((a) => a.projectId === project.id)) {
    yield* agents
      .remove(agent.id, "keep")
      .pipe(
        Effect.catch((err) =>
          Effect.logWarning(`Project ${project.id}: agent ${agent.id} not purged: ${err.message}`),
        ),
      );
  }
  const remaining = (yield* threads.list()).filter((t) => t.projectId === project.id);
  for (const thread of remaining) {
    yield* threads
      .remove(thread.id)
      .pipe(
        Effect.catch((err) =>
          Effect.logWarning(
            `Project ${project.id}: thread ${thread.id} not removed: ${err.message}`,
          ),
        ),
      );
  }
  // Deleting the project also forgets which worktrees Scuttle made.
  yield* threads.cleanupsSettled;
  yield* projects.remove(project.id);
  yield* pruneAttachments(db, issueImageIds);
});
