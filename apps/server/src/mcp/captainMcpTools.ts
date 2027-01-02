import * as C from "@scuttle/contracts";
import { GoalId, PreviewTabId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { CaptainService } from "../services/captain/CaptainService.ts";
import type { DriveService } from "../services/drive/DriveService.ts";
import type { GoalSwarmService } from "../services/captain/GoalSwarmService.ts";
import type { ThreadAskService } from "../services/captain/ThreadAskService.ts";
import type { ThreadService } from "../services/ThreadService.ts";
import type { PreviewService } from "../services/PreviewService.ts";
import type { McpExtension } from "./mcpExtensions.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const Read = Schema.Struct({ path: Schema.NonEmptyString });
const List = Schema.Struct({ subPath: Schema.optionalKey(Schema.NonEmptyString) });
const RecordPoint = Schema.Struct({ ...C.RecordGoalPointRequest.fields, goalId: GoalId });
const Errors = Schema.Struct({
  tabId: PreviewTabId,
  cursor: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
const Status = Schema.Struct({ status: Schema.String });
export const CAPTAIN_STATUS_TOOL = "scuttle_captain_status";
const tool = (
  name: string,
  title: string,
  description: string,
  schema: Schema.Top,
): McpToolDefinition => ({
  name,
  title,
  description,
  inputSchema: { ...Schema.toJsonSchemaDocument(schema).schema },
});
export const askSchema = Schema.toJsonSchemaDocument(C.CreateThreadAskRequest).schema;
export const CAPTAIN_MCP_TOOLS = [
  tool(
    CAPTAIN_STATUS_TOOL,
    "Set sidebar status",
    `Set the short line under your name in the sidebar. It posts nothing in chat. Say in plain words what is happening now, in 35 characters or fewer, so it makes sense on its own: no counts, IDs or tool names. Update it when the work moves on or finishes. An empty string clears it, and more than ${C.CAPTAIN_STATUS_MAX_LENGTH} characters is refused.`,
    Status,
  ),
  tool(
    "scuttle_drive_read",
    "Read Drive file",
    "Read a file from this captain's Drive or the current project Drive.",
    Read,
  ),
  tool(
    "scuttle_drive_write",
    "Write Drive file",
    "Save a versioned file in this captain's Drive or the current project Drive.",
    C.WriteDriveFileRequest,
  ),
  tool("scuttle_drive_list", "List Drive files", "List this thread's Drive directory.", List),
  tool(
    "scuttle_goal_record",
    "Record goal progress",
    "Record a metric for a goal on this thread or its captain.",
    RecordPoint,
  ),
  tool(
    "scuttle_swarm_propose",
    "Propose swarm",
    "Request a budget decision before launching workers.",
    C.ProposeSwarmRequest,
  ),
  tool(
    "scuttle_preview_errors",
    "Read preview errors",
    "Read console errors and failed requests since the previous cursor.",
    Errors,
  ),
];

export const captainExtension = ({
  captains,
  drive,
  asks,
  goals,
  threads,
  preview,
}: {
  captains: CaptainService["Service"];
  drive: DriveService["Service"];
  asks: ThreadAskService["Service"];
  goals: GoalSwarmService["Service"];
  threads: ThreadService["Service"];
  preview: PreviewService["Service"];
}): McpExtension => {
  const run = Effect.runPromise;
  return [
    [...CAPTAIN_MCP_TOOLS.map((t) => t.name), "scuttle_ask_user"],
    async (name, args, session) => {
      const id = ThreadId.make(session.threadId);
      const thread = await run(threads.get(id));
      if (thread.projectId !== session.projectId) throw new Error("Thread project mismatch.");
      const captain = thread.captain ? id : thread.captainThreadId;
      const scope = captain ? "captain" : "project";
      const scopeId = captain ?? thread.projectId;
      switch (name) {
        case CAPTAIN_STATUS_TOOL:
          return {
            status: await run(
              captains.setStatus(id, Schema.decodeUnknownSync(Status)(args).status),
            ),
          };
        case "scuttle_ask_user":
          return run(
            asks.createAsk(
              id,
              Schema.decodeUnknownSync(C.CreateThreadAskRequest)(args.ask ?? args),
            ),
          );
        case "scuttle_drive_read":
          return run(drive.readFile(scope, scopeId, Schema.decodeUnknownSync(Read)(args).path));
        case "scuttle_drive_list":
          return run(
            drive.listEntries(scope, scopeId, Schema.decodeUnknownSync(List)(args).subPath),
          );
        case "scuttle_drive_write": {
          const a = Schema.decodeUnknownSync(C.WriteDriveFileRequest)(args);
          return run(drive.writeFile(scope, scopeId, a.path, a.content, a.message));
        }
        case "scuttle_goal_record": {
          const point = Schema.decodeUnknownSync(RecordPoint)(args);
          const { goal } = await run(goals.getGoalWithPoints(point.goalId));
          if (goal.threadId !== id && goal.threadId !== captain)
            throw new Error("Goal belongs to another thread.");
          return run(goals.recordGoalPoint(point.goalId, { ...point, threadId: id }));
        }
        case "scuttle_swarm_propose":
          return run(goals.proposeSwarm(id, Schema.decodeUnknownSync(C.ProposeSwarmRequest)(args)));
        case "scuttle_preview_errors": {
          const { tabId, cursor } = Schema.decodeUnknownSync(Errors)(args);
          return run(preview.errors(tabId, id, cursor));
        }
        default:
          throw new Error("Unknown captain tool.");
      }
    },
  ];
};
