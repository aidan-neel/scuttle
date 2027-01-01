import {
  type AnswerThreadAskRequest,
  type BulkThreadActionRequest,
  CaptainCrewSummary,
  CaptainFacet,
  CaptainGoal,
  CaptainQuietRun,
  CaptainSwarm,
  type CreateFolderRequest,
  type CreateGoalRequest,
  type CreateSideChatRequest,
  type CreateThreadAskRequest,
  Folder,
  type ForkThreadRequest,
  GoalMetricPoint,
  HunkVerdict,
  type PromoteCaptainRequest,
  type ProposeSwarmRequest,
  type RecordGoalPointRequest,
  type SpawnSubagentRequest,
  SubagentRun,
  Thread,
  ThreadAsk,
  type ThreadAskStatus,
  TurnMessageVersion,
  type UpdateCaptainRequest,
  type UpdateFolderRequest,
  type UpdateGoalRequest,
  type UpsertHunkVerdictRequest,
} from "@scuttle/contracts";
import {
  type FolderId,
  type GoalId,
  type SwarmId,
  type ThreadAskId,
  ThreadId,
  type TurnId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type ClientRequestOptions,
  lazyDecode,
  patchJson,
  postJson,
  putJson,
  requestJsonSync,
  requestVoid,
} from "./httpHelpers.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const captains = lazyDecode(
  Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      captain: CaptainFacet,
      captainSummary: CaptainCrewSummary,
    }),
  ),
);
const captain = lazyDecode(CaptainFacet);
const crew = lazyDecode(Schema.Array(Thread));
const quietRuns = lazyDecode(Schema.Array(CaptainQuietRun));
const folders = lazyDecode(Schema.Array(Folder));
const folder = lazyDecode(Folder);
const archived = lazyDecode(Schema.Array(ThreadId));
const counts = lazyDecode(
  Schema.Struct({
    total: count,
    asks: count,
    approvals: count,
    openPrs: count,
    reviewFindings: count,
    byCaptainThreadId: Schema.Record(Schema.String, count),
  }),
);
const asks = lazyDecode(Schema.Array(ThreadAsk));
const ask = lazyDecode(ThreadAsk);
const thread = lazyDecode(Thread);
const runs = lazyDecode(Schema.Array(SubagentRun));
const run = lazyDecode(SubagentRun);
const versions = lazyDecode(Schema.Array(TurnMessageVersion));
const version = lazyDecode(TurnMessageVersion);
const verdicts = lazyDecode(Schema.Array(HunkVerdict));
const verdict = lazyDecode(HunkVerdict);
const goals = lazyDecode(Schema.Array(CaptainGoal));
const goal = lazyDecode(CaptainGoal);
const goalWithPoints = lazyDecode(
  Schema.Struct({ goal: CaptainGoal, points: Schema.Array(GoalMetricPoint) }),
);
const swarms = lazyDecode(Schema.Array(CaptainSwarm));
const swarm = lazyDecode(CaptainSwarm);
const resolution = lazyDecode(Schema.Struct({ swarm: CaptainSwarm, workersToSpawn: count }));

const enc = encodeURIComponent;
const threadPath = (id: ThreadId) => `/api/threads/${enc(id)}`;
const goalPath = (id: GoalId) => `/api/goals/${enc(id)}`;
const remove = { method: "DELETE" };

export const createCaptainApi = (baseUrl?: string, options?: ClientRequestOptions) => {
  const json = <A>(path: string, decode: (input: unknown) => A, init?: RequestInit) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode, options));
  const empty = (path: string, init: RequestInit) =>
    Effect.runPromise(requestVoid(baseUrl, path, init, options));

  return {
    listCaptains: () => json("/api/captains", captains),
    promoteCaptain: (id: ThreadId, body: PromoteCaptainRequest) =>
      json(`${threadPath(id)}/promote-captain`, captain, postJson(body)),
    demoteCaptain: (id: ThreadId) => empty(`${threadPath(id)}/captain`, remove),
    updateCaptain: (id: ThreadId, body: UpdateCaptainRequest) =>
      json(`${threadPath(id)}/captain`, captain, patchJson(body)),
    listCrewThreads: (id: ThreadId) => json(`${threadPath(id)}/crew`, crew),
    assignCrewThread: (id: ThreadId, crewId: ThreadId) =>
      empty(`${threadPath(id)}/crew/${enc(crewId)}`, postJson()),
    unassignCrewThread: (id: ThreadId, crewId: ThreadId) =>
      empty(`${threadPath(id)}/crew/${enc(crewId)}`, remove),
    listQuietRuns: (id: ThreadId) => json(`${threadPath(id)}/quiet-runs`, quietRuns),
    setKeepAwake: (id: ThreadId, enabled: boolean) =>
      empty(`${threadPath(id)}/keep-awake`, putJson({ enabled })),

    listFolders: () => json("/api/folders", folders),
    createFolder: (body: CreateFolderRequest) => json("/api/folders", folder, postJson(body)),
    updateFolder: (id: FolderId, body: UpdateFolderRequest) =>
      json(`/api/folders/${enc(id)}`, folder, patchJson(body)),
    deleteFolder: (id: FolderId) => empty(`/api/folders/${enc(id)}`, remove),
    reorderFolders: (orderedIds: ReadonlyArray<FolderId>) =>
      json("/api/folders/reorder", folders, postJson({ orderedIds })),
    applyBulkThreadAction: (body: BulkThreadActionRequest) =>
      empty("/api/threads/bulk-action", postJson(body)),
    archiveSettledWithoutOpenPrs: () => json("/api/threads/archive-settled", archived, postJson()),

    getNeedsYouCounts: () => json("/api/needs-you/counts", counts),
    listGlobalPendingAsks: () => json("/api/needs-you/asks", asks),
    listThreadAsks: (
      id: ThreadId,
      opts?: { readonly includeCrew?: boolean; readonly status?: ThreadAskStatus },
    ) => {
      const query = new URLSearchParams();
      if (opts?.includeCrew !== undefined) query.set("includeCrew", String(opts.includeCrew));
      if (opts?.status) query.set("status", opts.status);
      return json(`${threadPath(id)}/asks${query.size ? `?${query}` : ""}`, asks);
    },
    createThreadAsk: (id: ThreadId, body: CreateThreadAskRequest) =>
      json(`${threadPath(id)}/asks`, ask, postJson(body)),
    resolveThreadAsk: (id: ThreadAskId, body: AnswerThreadAskRequest) =>
      json(`/api/asks/${enc(id)}/resolve`, ask, postJson(body)),

    createSideChat: (id: ThreadId, body: CreateSideChatRequest) =>
      json(`${threadPath(id)}/side-chat`, thread, postJson(body)),
    forkThread: (id: ThreadId, body: ForkThreadRequest) =>
      json(`${threadPath(id)}/fork`, thread, postJson(body)),
    listSubagents: (id: ThreadId) => json(`${threadPath(id)}/subagents`, runs),
    spawnSubagent: (id: ThreadId, body: SpawnSubagentRequest) =>
      json(`${threadPath(id)}/subagents`, run, postJson(body)),
    listMessageVersions: (id: TurnId) => json(`/api/turns/${enc(id)}/versions`, versions),
    createMessageVersion: (id: TurnId, userMessage: string) =>
      json(`/api/turns/${enc(id)}/versions`, version, postJson({ userMessage })),
    listHunkVerdicts: (id: ThreadId) => json(`${threadPath(id)}/hunk-verdicts`, verdicts),
    upsertHunkVerdict: (id: ThreadId, body: UpsertHunkVerdictRequest) =>
      json(`${threadPath(id)}/hunk-verdicts`, verdict, putJson(body)),
    deleteHunkVerdict: (id: ThreadId, filePath: string, contentHash: string) =>
      empty(
        `${threadPath(id)}/hunk-verdicts?filePath=${enc(filePath)}&contentHash=${enc(contentHash)}`,
        remove,
      ),

    listGoals: (id: ThreadId) => json(`${threadPath(id)}/goals`, goals),
    createGoal: (id: ThreadId, body: CreateGoalRequest) =>
      json(`${threadPath(id)}/goals`, goal, postJson(body)),
    getGoal: (id: GoalId) => json(goalPath(id), goalWithPoints),
    updateGoal: (id: GoalId, body: UpdateGoalRequest) => json(goalPath(id), goal, patchJson(body)),
    recordGoalPoint: (id: GoalId, body: RecordGoalPointRequest) =>
      json(`${goalPath(id)}/points`, goal, postJson(body)),
    toggleGoalCriterion: (id: GoalId, criterionId: string) =>
      json(`${goalPath(id)}/criteria/${enc(criterionId)}/toggle`, goal, postJson()),
    listSwarms: (id: ThreadId) => json(`${threadPath(id)}/swarms`, swarms),
    proposeSwarm: (id: ThreadId, body: ProposeSwarmRequest) =>
      json(`${threadPath(id)}/swarms`, swarm, postJson(body)),
    resolveSwarmProposal: (
      id: SwarmId,
      decision: "approve" | "half_workers" | "cancel",
      overrides?: Partial<
        Pick<ProposeSwarmRequest, "plannedWorkers" | "maxBudgetUsd" | "maxTurnsPerWorker">
      >,
    ) => json(`/api/swarms/${enc(id)}/resolve`, resolution, postJson({ decision, overrides })),
  };
};
export type ScuttleCaptainApi = ReturnType<typeof createCaptainApi>;
