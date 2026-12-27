import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { GLOBAL_AGENT_CONTEXT_MAX_CHARS } from "./globalAgentContext.ts";

const Timestamp = Schema.String.check(Schema.isMaxLength(40));
const IsoTimestamp = Timestamp.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/),
  Schema.makeFilter(
    (value: string) => !Number.isNaN(Date.parse(value)) || "Send a real ISO 8601 date and time.",
  ),
);

export const CLOUD_AGENTS_MAX = 200;
export const SYNC_AGENTS_MAX_BODY_BYTES = 2 * 1024 * 1024;
export const CLOUD_THREADS_MAX = 1000;
export const CLOUD_TURNS_PER_THREAD_MAX = 200;
export const SYNC_THREADS_MAX_BODY_BYTES = 4 * 1024 * 1024;

const text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const label = (max: number) => Schema.String.check(Schema.isBetweenLength(1, max));
const utf8 = new TextEncoder();
const bytes = (max: number) =>
  text(max).check(
    Schema.makeFilter(
      (value) => utf8.encode(value).byteLength <= max || `Send at most ${max} UTF-8 bytes.`,
    ),
  );

export const CloudStateId = label(128).check(Schema.isPattern(/^(?!\.{1,2}$)[^\s\p{Cc}]+$/u));

const Time = Schema.NullOr(IsoTimestamp);
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Version = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const EnvironmentName = Schema.NullOr(label(120));
const Cwd = Schema.NullOr(label(4096));

const Scalar = Schema.Union([text(4096), Schema.Finite, Schema.Boolean, Schema.Null]);
const Attributes = Schema.Record(label(100), Scalar).check(Schema.isMaxProperties(64));
const Options = Schema.Record(
  label(100),
  Schema.Union([Scalar, Attributes, Schema.Array(Scalar).check(Schema.isMaxLength(64))]),
).check(Schema.isMaxProperties(64));
const Metadata = Schema.Record(
  label(100),
  Schema.Union([Scalar, Options, Schema.Array(Options).check(Schema.isMaxLength(64))]),
).check(
  Schema.isMaxProperties(64),
  Schema.makeFilter((value) => utf8.encode(JSON.stringify(value)).byteLength <= 16_384),
);
const ModelSelection = Metadata.check(Schema.isMinProperties(1));

const durableFields = {
  id: CloudStateId,
  runtime: label(64),
  modelSelection: ModelSelection,
  cloudProjectId: Schema.NullOr(CloudStateId),
  projectName: text(200),
  environmentId: Schema.NullOr(CloudStateId),
  environmentName: EnvironmentName,
  cwd: Cwd,
  bindingVersion: Version,
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
  deletedAt: Time,
};

export const CloudAgentMemory = Schema.Struct({
  id: CloudStateId,
  kind: label(64),
  content: text(16_384),
  pinned: Schema.Boolean,
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
  deletedAt: Time,
});
export type CloudAgentMemory = typeof CloudAgentMemory.Type;

export const CloudAgentIssue = Schema.Struct({
  id: CloudStateId,
  key: label(128),
  title: label(500),
  description: text(16_384),
  state: label(64),
  priority: Schema.Union([label(64), Count]),
  updatedAt: IsoTimestamp,
  deletedAt: Time,
});
export type CloudAgentIssue = typeof CloudAgentIssue.Type;

export const CloudAgentScratchpad = Schema.Struct({
  content: text(64 * 1024),
  updatedAt: IsoTimestamp,
});
export type CloudAgentScratchpad = typeof CloudAgentScratchpad.Type;

export const CLOUD_AGENT_ITEMS_MAX = 500;

export const CloudAgent = Schema.Struct({
  /**
   * Marks an orchestrator. Connect rejects unknown keys and stores this one, so it stays the wire
   * name for `Agent.kind`. Older machines also send it for their built-in agent.
   */
  isDefault: Schema.optionalKey(Schema.Boolean),
  ...durableFields,
  name: label(200),
  identiconStyle: Schema.NullOr(label(64)),
  purpose: text(4096),
  instructionsMd: text(64 * 1024),
  modelStack: Metadata,
  useGlobalContext: Schema.Boolean,
  checkInIntervalMinutes: Schema.NullOr(Count),
  lastCheckInAt: Time,
  lastSummary: Schema.NullOr(text(16_384)),
  pinned: Schema.Boolean,
  needsAttention: Schema.Boolean,
  primaryThreadId: CloudStateId,
  scratchpad: Schema.NullOr(CloudAgentScratchpad),
  memories: Schema.Array(CloudAgentMemory).check(Schema.isMaxLength(CLOUD_AGENT_ITEMS_MAX)),
  issues: Schema.Array(CloudAgentIssue).check(Schema.isMaxLength(CLOUD_AGENT_ITEMS_MAX)),
});
export type CloudAgent = typeof CloudAgent.Type;

const Agents = Schema.Array(CloudAgent).check(Schema.isMaxLength(CLOUD_AGENTS_MAX));

export const SyncCloudAgentsRequest = Schema.Struct({ agents: Agents });
export type SyncCloudAgentsRequest = typeof SyncCloudAgentsRequest.Type;

export const CloudAgentsSnapshot = Schema.Struct({ agents: Agents, syncedAt: IsoTimestamp });
export type CloudAgentsSnapshot = typeof CloudAgentsSnapshot.Type;

export const SwapCloudEnvironmentRequest = Schema.Struct({
  targetEnvironmentId: Schema.NullOr(CloudStateId),
  targetEnvironmentName: Schema.optionalKey(EnvironmentName),
  targetCwd: Schema.optionalKey(Cwd),
  expectedBindingVersion: Schema.optionalKey(Version),
  targetCloudProjectId: Schema.optionalKey(Schema.NullOr(CloudStateId)),
  targetProjectName: Schema.optionalKey(text(200)),
  summary: Schema.optionalKey(text(4096)),
});
export type SwapCloudEnvironmentRequest = typeof SwapCloudEnvironmentRequest.Type;

export const UpdateCloudThreadRequest = Schema.Struct({
  title: Schema.optionalKey(label(500)),
  settledAt: Schema.optionalKey(Time),
  pinnedAt: Schema.optionalKey(Time),
  archivedAt: Schema.optionalKey(Time),
  unreadAt: Schema.optionalKey(Time),
}).check(
  Schema.makeFilter(
    (value: { readonly title?: string }) =>
      Object.keys(value).length > 0 || "Send at least one field.",
  ),
);
export type UpdateCloudThreadRequest = typeof UpdateCloudThreadRequest.Type;

export const UpdateCloudAgentRequest = Schema.Struct({
  name: Schema.optionalKey(label(200)),
  purpose: Schema.optionalKey(text(4096)),
  pinned: Schema.optionalKey(Schema.Boolean),
  needsAttention: Schema.optionalKey(Schema.Boolean),
}).check(
  Schema.makeFilter(
    (value: { readonly name?: string }) =>
      Object.keys(value).length > 0 || "Send at least one field.",
  ),
);
export type UpdateCloudAgentRequest = typeof UpdateCloudAgentRequest.Type;

export const CloudThread = Schema.Struct({
  ...durableFields,
  title: label(500),
  branch: Schema.NullOr(label(512)),
  runtimeMode: label(64),
  interactionMode: label(64),
  status: Schema.Union([Metadata, label(64)]),
  settledAt: Time,
  activeSummary: Schema.NullOr(text(16_384)),
  agentId: Schema.NullOr(CloudStateId),
  pinnedAt: Time,
  archivedAt: Time,
  unreadAt: Time,
  handoffs: Schema.Array(Metadata).check(Schema.isMaxLength(100)),
});
export type CloudThread = typeof CloudThread.Type;

export const CloudTurn = Schema.Struct({
  threadId: CloudStateId,
  turnId: CloudStateId,
  seq: Count,
  userMessage: bytes(64 * 1024),
  assistantMessage: bytes(128 * 1024),
  finalReport: Schema.NullOr(bytes(64 * 1024)),
  status: label(64),
  errorMessage: Schema.NullOr(bytes(16 * 1024)),
  modelSelection: ModelSelection,
  usage: Schema.NullOr(Metadata),
  costUsd: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  createdAt: IsoTimestamp,
  completedAt: Time,
  updatedAt: IsoTimestamp,
});
export type CloudTurn = typeof CloudTurn.Type;

const Threads = Schema.Array(CloudThread).check(Schema.isMaxLength(CLOUD_THREADS_MAX));

export const SyncCloudThreadsRequest = Schema.Struct({
  threads: Threads,
  turns: Schema.optionalKey(Schema.Array(CloudTurn).check(Schema.isMaxLength(2000))),
});
export type SyncCloudThreadsRequest = typeof SyncCloudThreadsRequest.Type;

export const CloudThreadsSnapshot = Schema.Struct({ threads: Threads, syncedAt: IsoTimestamp });
export type CloudThreadsSnapshot = typeof CloudThreadsSnapshot.Type;

export const CloudThreadDetailResponse = Schema.Struct({
  thread: CloudThread,
  turns: Schema.Array(CloudTurn).check(Schema.isMaxLength(CLOUD_TURNS_PER_THREAD_MAX)),
});
export type CloudThreadDetailResponse = typeof CloudThreadDetailResponse.Type;

const ContextContent = text(GLOBAL_AGENT_CONTEXT_MAX_CHARS);

export const CloudGlobalAgentContext = Schema.Struct({ content: ContextContent, updatedAt: Time });
export type CloudGlobalAgentContext = typeof CloudGlobalAgentContext.Type;

export const PutCloudGlobalAgentContextRequest = Schema.Struct({
  content: ContextContent,
  updatedAt: Schema.optionalKey(IsoTimestamp),
});
export type PutCloudGlobalAgentContextRequest = typeof PutCloudGlobalAgentContextRequest.Type;

const Enabled = Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true)));

export const PushPreferences = Schema.Struct({
  needsInput: Enabled,
  approvals: Enabled,
  workerQuestions: Enabled,
  turnCompleted: Enabled,
  turnFailed: Enabled,
  checkIns: Enabled,
});
export type PushPreferences = typeof PushPreferences.Type;

export const DeviceToken = Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{32,256}$/));

export const RegisterPushDeviceRequest = Schema.Struct({
  deviceToken: DeviceToken,
  platform: Schema.Literal("ios"),
  apnsEnvironment: Schema.Literals(["production", "sandbox"]),
  deviceName: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 120))),
  preferences: Schema.optionalKey(PushPreferences),
});
export type RegisterPushDeviceRequest = typeof RegisterPushDeviceRequest.Type;

export const PushNotificationCategory = Schema.Literals([
  "approval",
  "question",
  "needs_input",
  "turn_completed",
  "turn_failed",
  "check_in",
]);
export type PushNotificationCategory = typeof PushNotificationCategory.Type;

const LinkId = Schema.optionalKey(Schema.NullOr(CloudStateId));

export const SendPushNotifyRequest = Schema.Struct({
  category: PushNotificationCategory,
  title: Schema.String.check(Schema.isBetweenLength(1, 140)),
  body: Schema.String.check(Schema.isMaxLength(400)),
  environmentId: LinkId,
  threadId: LinkId,
  agentId: LinkId,
  collapseId: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[\x20-\x7e]{1,64}$/))),
});
export type SendPushNotifyRequest = typeof SendPushNotifyRequest.Type;

export const SendPushNotifyResponse = Schema.Struct({
  sent: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  skipped: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  disabled: Schema.Boolean,
});
export type SendPushNotifyResponse = typeof SendPushNotifyResponse.Type;

export const CloudThreadsQuery = Schema.Struct({
  environmentId: Schema.optionalKey(CloudStateId),
  since: Schema.optionalKey(IsoTimestamp),
  includeDeleted: Schema.optionalKey(Schema.Literals(["true", "false"]).transform([true, false])),
  limit: Schema.optionalKey(
    Schema.NumberFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1, maximum: CLOUD_THREADS_MAX }),
    ),
  ),
});
export type CloudThreadsQuery = typeof CloudThreadsQuery.Type;

export const cloudThreadsSearch = (query: CloudThreadsQuery) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) params.set(key, String(value));

  return params.size === 0 ? "" : `?${params}`;
};
