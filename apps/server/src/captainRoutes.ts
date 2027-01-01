import * as C from "@scuttle/contracts";
import { ThreadId, GoalId, SwarmId, ThreadAskId, FolderId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { badRequest, matchRoute, readAndDecode, jsonError } from "./httpHelpers.ts";
import { CaptainService } from "./services/captain/CaptainService.ts";
import { FolderService } from "./services/captain/FolderService.ts";
import { ThreadAskService } from "./services/captain/ThreadAskService.ts";
import { WorkSplitService } from "./services/captain/WorkSplitService.ts";
import { GoalSwarmService, SwarmOverrides } from "./services/captain/GoalSwarmService.ts";
import * as Ops from "./services/captain/captainOperations.ts";

const { respond, respondEmpty } = badRequest;
const Reorder = Schema.Struct({ orderedIds: Schema.Array(FolderId) });
const Decision = Schema.Struct({
  overrides: Schema.optionalKey(SwarmOverrides),
  decision: Schema.Literals(["approve", "half_workers", "cancel"]),
});
const Quiet = Schema.Struct({
  source: Schema.String,
  summary: Schema.String,
  eventCount: Schema.optionalKey(C.CaptainQuietRun.fields.eventCount),
});
const Awake = Schema.Struct({ enabled: Schema.Boolean });
const Version = Schema.Struct({ userMessage: Schema.String });
const AskQuery = Schema.Struct({
  includeCrew: Schema.optionalKey(Schema.Literals(["true", "false"])),
  status: Schema.optionalKey(C.ThreadAskStatus),
});
export const handleCaptainApiRequest = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const { pathname, searchParams } = url;
    const { method } = request;
    const body = <A, E, R, B>(schema: Schema.Decoder<A>, run: (a: A) => Effect.Effect<B, E, R>) =>
      readAndDecode(request, schema).pipe(Effect.flatMap(run));
    switch (method + " " + pathname) {
      case "GET /api/captains":
        return yield* respond((yield* CaptainService).listCaptains());
      case "GET /api/folders":
        return yield* respond((yield* FolderService).listFolders());
      case "POST /api/folders":
        return yield* respond(body(C.CreateFolderRequest, (yield* FolderService).createFolder));
      case "POST /api/folders/reorder": {
        const folders = yield* FolderService;
        return yield* respond(body(Reorder, (a) => folders.reorderFolders(a.orderedIds)));
      }
      case "POST /api/threads/bulk-action":
        return yield* respondEmpty(
          body(C.BulkThreadActionRequest, (yield* FolderService).applyBulkAction),
        );
      case "POST /api/threads/archive-settled":
        return yield* respond((yield* FolderService).archiveSettledWithoutOpenPrs());
      case "GET /api/needs-you/counts":
        return yield* respond((yield* ThreadAskService).getNeedsYouCounts());
      case "GET /api/needs-you/asks":
        return yield* respond((yield* ThreadAskService).listGlobalPendingAsks());
    }
    const folder = matchRoute(pathname, /^\/api\/folders\/([^/]+)$/);
    if (folder) {
      const id = FolderId.make(folder[0]!);
      const folders = yield* FolderService;
      if (method === "PATCH")
        return yield* respond(body(C.UpdateFolderRequest, (a) => folders.updateFolder(id, a)));
      if (method === "DELETE") return yield* respondEmpty(folders.deleteFolder(id));
    }
    const goal = /^\/api\/goals\/([^/]+)(?:\/(points|criteria\/([^/]+)\/toggle))?$/.exec(pathname);
    if (goal) {
      const goals = yield* GoalSwarmService;
      const id = GoalId.make(decodeURIComponent(goal[1]!));
      if (method === "GET" && !goal[2]) return yield* respond(goals.getGoalWithPoints(id));
      if (method === "PATCH" && !goal[2])
        return yield* respond(body(C.UpdateGoalRequest, (a) => goals.updateGoal(id, a)));
      if (method === "POST" && goal[2] === "points")
        return yield* respond(body(C.RecordGoalPointRequest, (a) => goals.recordGoalPoint(id, a)));
      if (method === "POST" && goal[3])
        return yield* respond(goals.toggleGoalCriterion(id, decodeURIComponent(goal[3])));
    }
    const resolve = matchRoute(pathname, /^\/api\/(asks|swarms)\/([^/]+)\/resolve$/);
    if (resolve && method === "POST") {
      if (resolve[0] === "asks") {
        const asks = yield* ThreadAskService;
        return yield* respond(
          body(C.AnswerThreadAskRequest, (a) => asks.resolveAsk(ThreadAskId.make(resolve[1]!), a)),
        );
      }
      const goals = yield* GoalSwarmService;
      return yield* respond(
        body(Decision, (a) =>
          goals.resolveSwarmProposal(SwarmId.make(resolve[1]!), a.decision, a.overrides, true),
        ),
      );
    }
    const versions = matchRoute(pathname, /^\/api\/turns\/([^/]+)\/versions$/);
    if (versions) {
      const turn = TurnId.make(versions[0]!);
      if (method === "GET")
        return yield* respond((yield* WorkSplitService).listMessageVersions(turn));
      if (method === "POST")
        return yield* respond(body(Version, (a) => Ops.version(turn, a.userMessage)));
    }
    const crew = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/crew\/([^/]+)$/);
    if (crew) {
      const owner = ThreadId.make(crew[0]!);
      const child = ThreadId.make(crew[1]!);
      const captains = yield* CaptainService;
      if (method === "POST") return yield* respondEmpty(captains.assignCrewThread(owner, child));
      if (method === "DELETE")
        return yield* respondEmpty(captains.unassignCrewThread(child, owner));
    }
    const match = matchRoute(
      pathname,
      /^\/api\/threads\/([^/]+)\/(promote-captain|captain|crew|quiet-runs|keep-awake|asks|side-chat|fork|subagents|hunk-verdicts|goals|swarms)$/,
    );
    if (!match) return null;
    const id = ThreadId.make(match[0]!);
    const captains = yield* CaptainService;
    const goals = yield* GoalSwarmService;
    const asks = yield* ThreadAskService;
    switch (method + " " + match[1]) {
      case "POST promote-captain":
        return yield* respond(body(C.PromoteCaptainRequest, (a) => Ops.promote(id, a)));
      case "PATCH captain":
        return yield* respond(body(C.UpdateCaptainRequest, (a) => captains.updateCaptain(id, a)));
      case "DELETE captain":
        return yield* respondEmpty(captains.demoteThread(id));
      case "GET crew":
        return yield* respond(captains.listCrewThreads(id));
      case "GET quiet-runs":
        return yield* respond(captains.listQuietRuns(id));
      case "POST quiet-runs":
        return yield* respond(body(Quiet, (a) => captains.recordQuietRun(id, a)));
      case "PUT keep-awake":
        return yield* respondEmpty(body(Awake, (a) => captains.setKeepAwake(id, a.enabled)));
      case "GET asks":
        return yield* respond(
          Schema.decodeUnknownEffect(AskQuery)(Object.fromEntries(searchParams)).pipe(
            Effect.flatMap((q) => asks.listAsks(id, q.status, q.includeCrew === "true")),
          ),
        );
      case "POST asks":
        return yield* respond(body(C.CreateThreadAskRequest, (a) => asks.createAsk(id, a)));
      case "POST side-chat":
        return yield* respond(body(C.CreateSideChatRequest, (a) => Ops.split(id, a)));
      case "POST fork":
        return yield* respond(body(C.ForkThreadRequest, (a) => Ops.split(id, a)));
      case "GET subagents":
        return yield* respond((yield* WorkSplitService).listSubagentRuns(id));
      case "POST subagents":
        return yield* respond(body(C.SpawnSubagentRequest, (a) => Ops.spawn(id, a)));
      case "GET hunk-verdicts":
        return yield* respond(Ops.verdicts(id));
      case "PUT hunk-verdicts":
        return yield* respond(body(C.UpsertHunkVerdictRequest, (a) => Ops.verdicts(id, a)));
      case "DELETE hunk-verdicts": {
        const filePath = searchParams.get("filePath"),
          contentHash = searchParams.get("contentHash");
        if (!filePath || !contentHash) return jsonError("Missing filePath or contentHash.", 400);
        return yield* respondEmpty(Ops.verdicts(id, { filePath, contentHash }));
      }
      case "GET goals":
        return yield* respond(goals.listGoals(id));
      case "POST goals":
        return yield* respond(body(C.CreateGoalRequest, (a) => goals.createGoal(id, a)));
      case "GET swarms":
        return yield* respond(goals.listSwarms(id));
      case "POST swarms":
        return yield* respond(body(C.ProposeSwarmRequest, (a) => goals.proposeSwarm(id, a)));
      default:
        return null;
    }
  });
