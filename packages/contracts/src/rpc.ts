import {
  AgentId,
  AgentIssueId,
  AgentMemoryId,
  DesignArtboardId,
  DevServerId,
  DesignCommentId,
  DesignFileId,
  McpServerId,
  PreviewTabId,
  ProjectId,
  PrWatchId,
  ScheduledTaskId,
  ThreadId,
  TunnelId,
  TurnId,
} from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { DevServerSnapshot, TunnelSnapshot } from "./devServer.ts";
import {
  Agent,
  AgentCheckIn,
  AgentDelegation,
  AgentDelegationQuestion,
  AgentMemory,
} from "./agent.ts";
import { AgentIssue, AgentIssueActivity } from "./agentIssue.ts";
import { DeviceServiceState } from "./device.ts";
import { EnvironmentBinding, EnvironmentHandoff } from "./environment.ts";
import { ScopedModelTierConfigs, ScuttleSkill, SkillSettings } from "./astack.ts";
import {
  DesignArtboard,
  DesignComment,
  DesignFile,
  DesignPresence,
  DesignSelection,
} from "./design.ts";
import { GithubSyncUpdatedEvent } from "./githubIssues.ts";
import { GlobalAgentContext } from "./globalAgentContext.ts";
import { ThreadCompactionEvent, ThreadLive } from "./live.ts";
import { ExternalMcpServer } from "./mcpServer.ts";
import { ModelPerfRun } from "./performance.ts";
import { PreviewTab } from "./preview.ts";
import { ProviderSnapshot } from "./provider.ts";
import { PrWatch } from "./prWatch.ts";
import { ReviewDeletedEvent, ReviewSettingsUpdatedEvent, ReviewUpsertedEvent } from "./review.ts";
import { ScheduledTask, ScheduledTaskRun } from "./schedule.ts";
import { SecretRequestUpdatedEvent } from "./secrets.ts";
import { QueuedTurn, ThreadCheckpoint } from "./thread.ts";
import { ThreadVisualization } from "./viz.ts";
import { UpdateOverview } from "./update.ts";
import { UsageLimitsUpdatedEvent } from "./usageLimits.ts";
import { ReviewProofUpdatedEvent } from "./verification.ts";
import { SelfDevStatusEvent } from "./selfDev.ts";
import { ActivityItem, PendingApproval, Project, Thread, ThreadTurn } from "./workspace.ts";

export const HealthStatus = Schema.Struct({
  status: Schema.Literals(["ok"]),
  service: Schema.String,
  version: Schema.String,
  uptimeMs: Schema.Number,
  databaseReady: Schema.Boolean,
  timestamp: Schema.String,
  platform: Schema.optionalKey(Schema.String),
  wslDistro: Schema.optionalKey(Schema.String),
  hostname: Schema.optionalKey(Schema.String),
  /** This server's own machine in Scuttle Connect, once a heartbeat for it succeeded. */
  linkedEnvironment: Schema.optionalKey(EnvironmentBinding),
});
export type HealthStatus = typeof HealthStatus.Type;

const PingRequest = Schema.Struct({
  kind: Schema.Literals(["ping"]),
  id: Schema.String,
});

const HealthRequest = Schema.Struct({
  kind: Schema.Literals(["health"]),
  id: Schema.String,
});

export const SubscribeFilter = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("all") }),
  Schema.Struct({
    kind: Schema.Literal("workers"),
    threadIds: Schema.Array(ThreadId),
  }),
  /** Every event, with streamed text and activities only for the threads a client shows. */
  Schema.Struct({ kind: Schema.Literal("watching"), threadIds: Schema.Array(ThreadId) }),
]);
export type SubscribeFilter = typeof SubscribeFilter.Type;

const SubscribeRequest = Schema.Struct({
  kind: Schema.Literal("subscribe"),
  id: Schema.String,
  filter: SubscribeFilter,
});

export const RpcRequest = Schema.Union([PingRequest, HealthRequest, SubscribeRequest]);
export type RpcRequest = typeof RpcRequest.Type;

const PongResponse = Schema.Struct({
  kind: Schema.Literals(["pong"]),
  id: Schema.String,
  serverTime: Schema.String,
});

const HealthResponse = Schema.Struct({
  kind: Schema.Literals(["health"]),
  id: Schema.String,
  health: HealthStatus,
});

const RpcErrorResponse = Schema.Struct({
  kind: Schema.Literals(["error"]),
  id: Schema.optionalKey(Schema.String),
  code: Schema.String,
  message: Schema.String,
});

const SubscribeResponse = Schema.Struct({
  kind: Schema.Literal("response"),
  id: Schema.String,
  ok: Schema.Literal(true),
  result: Schema.Struct({ filter: SubscribeFilter }),
});

export const RpcResponse = Schema.Union([
  PongResponse,
  HealthResponse,
  RpcErrorResponse,
  SubscribeResponse,
]);
export type RpcResponse = typeof RpcResponse.Type;

const ProjectUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["project.upserted"]),
  project: Project,
});

const ProjectDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["project.deleted"]),
  projectId: ProjectId,
});

export const ThreadUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["thread.upserted"]),
  thread: Thread,
});

export const ThreadDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["thread.deleted"]),
  threadId: ThreadId,
  parentThreadId: Schema.optionalKey(ThreadId),
});

export const TurnUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["turn.upserted"]),
  turn: ThreadTurn,
});

export const TurnDeltaEvent = Schema.Struct({
  kind: Schema.Literals(["turn.delta"]),
  threadId: ThreadId,
  turnId: TurnId,
  channel: Schema.Literals(["assistant", "thinking"]),
  delta: Schema.String,
  offset: Schema.optionalKey(Schema.Number),
});

export const TurnActivityEvent = Schema.Struct({
  kind: Schema.Literals(["turn.activity"]),
  activity: ActivityItem,
});

export const ThreadLiveEvent = Schema.Struct({
  kind: Schema.Literals(["thread.live"]),
  live: ThreadLive,
});

export const ApprovalUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["approval.updated"]),
  approval: PendingApproval,
});

const ProviderUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["provider.updated"]),
  provider: ProviderSnapshot,
});

const AgentUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.upserted"]),
  agent: Agent,
});

const AgentDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.deleted"]),
  agentId: AgentId,
});

const AgentMemoryUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.memory.upserted"]),
  memory: AgentMemory,
});

const AgentMemoryDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.memory.deleted"]),
  agentId: AgentId,
  memoryId: AgentMemoryId,
});

const AgentIssueUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.issue.upserted"]),
  issue: AgentIssue,
});

const AgentIssueDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.issue.deleted"]),
  agentId: AgentId,
  issueId: AgentIssueId,
});

const AgentIssueActivityCreatedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.issue.activity.created"]),
  activity: AgentIssueActivity,
});

const AgentDelegationUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.delegation.upserted"]),
  delegation: AgentDelegation,
});

const AgentDelegationQuestionUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.delegation.question.upserted"]),
  question: AgentDelegationQuestion,
});

const AgentCheckInCreatedEvent = Schema.Struct({
  kind: Schema.Literals(["agent.checkin.created"]),
  checkIn: AgentCheckIn,
});

const ModelTiersUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["modelTiers.updated"]),
  modelTiers: ScopedModelTierConfigs,
});

const CheckpointCreatedEvent = Schema.Struct({
  kind: Schema.Literals(["checkpoint.created"]),
  checkpoint: ThreadCheckpoint,
});

const ThreadRewoundEvent = Schema.Struct({
  kind: Schema.Literals(["thread.rewound"]),
  threadId: ThreadId,
  checkpointOrdinal: Schema.Number,
});

const QueueUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["queue.updated"]),
  threadId: ThreadId,
  queuedTurns: Schema.Array(QueuedTurn),
});

const VizUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["viz.upserted"]),
  visualization: ThreadVisualization,
});

const EnvironmentHandoffEvent = Schema.Struct({
  kind: Schema.Literals(["thread.environmentHandoff"]),
  handoff: EnvironmentHandoff,
});

const PerfRecordedEvent = Schema.Struct({
  kind: Schema.Literals(["perf.recorded"]),
  run: ModelPerfRun,
});

const PerfSettingsUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["perf.settings.updated"]),
  trackingEnabled: Schema.Boolean,
});

const SkillSettingsUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["skills.settings.updated"]),
  settings: SkillSettings,
});

const SkillCatalogUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["skills.catalog.updated"]),
  skills: Schema.Array(ScuttleSkill),
});

const PreviewTabUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["preview.updated"]),
  tab: PreviewTab,
});

const PreviewTabClosedEvent = Schema.Struct({
  kind: Schema.Literals(["preview.closed"]),
  tabId: PreviewTabId,
  threadId: Schema.optionalKey(ThreadId),
});

const PrWatchUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["prWatch.updated"]),
  watch: PrWatch,
});

const PrWatchDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["prWatch.deleted"]),
  watchId: PrWatchId,
  threadId: ThreadId,
});

const ScheduleUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["schedule.updated"]),
  task: ScheduledTask,
});

const ScheduleDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["schedule.deleted"]),
  taskId: ScheduledTaskId,
});

const ScheduleRunUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["schedule.run.upserted"]),
  run: ScheduledTaskRun,
});

const DesignFileUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["design.file.upserted"]),
  file: DesignFile,
});

const DesignFileDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["design.file.deleted"]),
  fileId: DesignFileId,
});

const DesignArtboardUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["design.artboard.upserted"]),
  artboard: DesignArtboard,
});

const DesignArtboardDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["design.artboard.deleted"]),
  fileId: DesignFileId,
  artboardId: DesignArtboardId,
});

const DesignSelectionUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["design.selection.updated"]),
  selection: DesignSelection,
});

const DesignPresenceUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["design.presence.updated"]),
  presence: DesignPresence,
});

const DesignPresenceClearedEvent = Schema.Struct({
  kind: Schema.Literals(["design.presence.cleared"]),
  threadId: ThreadId,
});

const DesignCommentUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["design.comment.upserted"]),
  comment: DesignComment,
});

const DesignCommentDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["design.comment.deleted"]),
  fileId: DesignFileId,
  commentId: DesignCommentId,
});

const McpServerUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["mcpServer.upserted"]),
  server: ExternalMcpServer,
});

const McpServerDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["mcpServer.deleted"]),
  serverId: McpServerId,
});

const DeviceStateUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["device.state.updated"]),
  state: DeviceServiceState,
});

const UpdateStatusEvent = Schema.Struct({
  kind: Schema.Literals(["update.status"]),
  overview: UpdateOverview,
});

const DevServerUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["devServer.updated"]),
  server: DevServerSnapshot,
});

const DevServerRemovedEvent = Schema.Struct({
  kind: Schema.Literals(["devServer.removed"]),
  serverId: DevServerId,
});

const TunnelUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["tunnel.updated"]),
  tunnel: TunnelSnapshot,
});

const TunnelClosedEvent = Schema.Struct({
  kind: Schema.Literals(["tunnel.closed"]),
  tunnelId: TunnelId,
});

const GlobalAgentContextUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["globalAgentContext.updated"]),
  context: GlobalAgentContext,
});

export const ServerPushEvent = Schema.Union([
  ProjectUpsertedEvent,
  ProjectDeletedEvent,
  ThreadUpsertedEvent,
  ThreadDeletedEvent,
  TurnUpsertedEvent,
  TurnDeltaEvent,
  TurnActivityEvent,
  ThreadLiveEvent,
  ThreadCompactionEvent,
  ApprovalUpdatedEvent,
  ProviderUpdatedEvent,
  AgentUpsertedEvent,
  AgentDeletedEvent,
  AgentMemoryUpsertedEvent,
  AgentMemoryDeletedEvent,
  AgentIssueUpsertedEvent,
  AgentIssueDeletedEvent,
  AgentIssueActivityCreatedEvent,
  AgentDelegationUpsertedEvent,
  AgentDelegationQuestionUpsertedEvent,
  AgentCheckInCreatedEvent,
  ModelTiersUpdatedEvent,
  CheckpointCreatedEvent,
  ThreadRewoundEvent,
  QueueUpdatedEvent,
  VizUpsertedEvent,
  EnvironmentHandoffEvent,
  PerfRecordedEvent,
  PerfSettingsUpdatedEvent,
  SkillSettingsUpdatedEvent,
  SkillCatalogUpdatedEvent,
  PreviewTabUpdatedEvent,
  PreviewTabClosedEvent,
  ReviewProofUpdatedEvent,
  GithubSyncUpdatedEvent,
  PrWatchUpdatedEvent,
  PrWatchDeletedEvent,
  ScheduleUpdatedEvent,
  ScheduleDeletedEvent,
  ScheduleRunUpsertedEvent,
  SecretRequestUpdatedEvent,
  DesignFileUpsertedEvent,
  DesignFileDeletedEvent,
  DesignArtboardUpsertedEvent,
  DesignArtboardDeletedEvent,
  DesignSelectionUpdatedEvent,
  DesignPresenceUpdatedEvent,
  DesignPresenceClearedEvent,
  DesignCommentUpsertedEvent,
  DesignCommentDeletedEvent,
  McpServerUpsertedEvent,
  McpServerDeletedEvent,
  UpdateStatusEvent,
  UsageLimitsUpdatedEvent,
  DeviceStateUpdatedEvent,
  DevServerUpdatedEvent,
  DevServerRemovedEvent,
  TunnelUpdatedEvent,
  TunnelClosedEvent,
  GlobalAgentContextUpdatedEvent,
  ReviewUpsertedEvent,
  ReviewDeletedEvent,
  ReviewSettingsUpdatedEvent,
  SelfDevStatusEvent,
]);
export type ServerPushEvent = typeof ServerPushEvent.Type;

export const ServerWsMessage = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("resync") }),
  PongResponse,
  HealthResponse,
  RpcErrorResponse,
  ...ServerPushEvent.members,
]);
export type ServerWsMessage = typeof ServerWsMessage.Type;
