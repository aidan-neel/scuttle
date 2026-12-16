import { McpServerId, ProjectId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ProviderKind } from "./provider.ts";
import { TurnOrigin } from "./thread.ts";

export const ExternalMcpTransport = Schema.Literals(["stdio", "http"]);
export type ExternalMcpTransport = typeof ExternalMcpTransport.Type;

const ExternalMcpScope = Schema.Literals(["global", "project"]);

const StringRecord = Schema.Record(Schema.String, Schema.String);

export const ExternalMcpServer = Schema.Struct({
  id: McpServerId,
  name: Schema.String,
  transport: ExternalMcpTransport,
  command: Schema.optionalKey(Schema.String),
  args: Schema.Array(Schema.String),
  env: StringRecord,
  url: Schema.optionalKey(Schema.String),
  headers: StringRecord,
  enabled: Schema.Boolean,
  scope: ExternalMcpScope,
  projectId: Schema.optionalKey(ProjectId),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ExternalMcpServer = typeof ExternalMcpServer.Type;

export const CreateExternalMcpServerInput = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1)),
  transport: ExternalMcpTransport,
  command: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  env: Schema.optionalKey(StringRecord),
  url: Schema.optionalKey(Schema.String),
  headers: Schema.optionalKey(StringRecord),
  enabled: Schema.optionalKey(Schema.Boolean),
  projectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
});
export type CreateExternalMcpServerInput = typeof CreateExternalMcpServerInput.Type;

export const UpdateExternalMcpServerInput = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  transport: Schema.optionalKey(ExternalMcpTransport),
  command: Schema.optionalKey(Schema.NullOr(Schema.String)),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  env: Schema.optionalKey(StringRecord),
  url: Schema.optionalKey(Schema.NullOr(Schema.String)),
  headers: Schema.optionalKey(StringRecord),
  enabled: Schema.optionalKey(Schema.Boolean),
  projectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
});
export type UpdateExternalMcpServerInput = typeof UpdateExternalMcpServerInput.Type;

export const TestExternalMcpServerResult = Schema.Struct({
  ok: Schema.Boolean,
  serverName: Schema.optionalKey(Schema.String),
  toolCount: Schema.Number,
  tools: Schema.Array(Schema.String),
  latencyMs: Schema.Number,
  error: Schema.optionalKey(Schema.String),
});
export type TestExternalMcpServerResult = typeof TestExternalMcpServerResult.Type;

export const ThreadSearchRole = Schema.Literals(["title", "user", "assistant"]);
export type ThreadSearchRole = typeof ThreadSearchRole.Type;

export const ThreadSearchMatch = Schema.Struct({
  threadId: ThreadId,
  threadTitle: Schema.String,
  projectId: ProjectId,
  projectName: Schema.String,
  branch: Schema.String,
  providerKind: ProviderKind,
  turnId: Schema.optionalKey(TurnId),
  role: ThreadSearchRole,
  origin: Schema.optionalKey(TurnOrigin.pick(["user", "system", "agent", "bounce"])),
  authorName: Schema.optionalKey(Schema.String),
  snippet: Schema.String,
  matchedAt: Schema.String,
});
export type ThreadSearchMatch = typeof ThreadSearchMatch.Type;

export const ThreadSearchResponse = Schema.Struct({
  query: Schema.String,
  matches: Schema.Array(ThreadSearchMatch),
});
export type ThreadSearchResponse = typeof ThreadSearchResponse.Type;
