import {
  HunkVerdictId,
  MessageVersionId,
  SubagentRunId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ModelSelection } from "./provider.ts";

export const ThreadSplitKind = Schema.Literals([
  "side_chat",
  "fork",
  "fork_summary",
  "subagent",
  "crew",
]);
export type ThreadSplitKind = typeof ThreadSplitKind.Type;

export const SubagentMode = Schema.Literals(["read", "write"]);
export type SubagentMode = typeof SubagentMode.Type;

const Depth = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }));
export const SubagentRun = Schema.Struct({
  id: SubagentRunId,
  rootThreadId: ThreadId,
  parentThreadId: ThreadId,
  childThreadId: ThreadId,
  depth: Depth,
  dottedPath: Schema.NonEmptyString,
  mode: SubagentMode,
  title: Schema.String,
  status: Schema.Literals(["running", "completed", "failed", "canceled"]),
  summary: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  completedAt: Schema.NullOr(Schema.String),
});
export type SubagentRun = typeof SubagentRun.Type;

export const CreateSideChatRequest = Schema.Struct({
  title: Schema.optionalKey(Schema.NonEmptyString),
  prompt: Schema.optionalKey(Schema.String),
  sourceTurnId: Schema.optionalKey(TurnId),
  selectedText: Schema.optionalKey(Schema.String),
});
export type CreateSideChatRequest = typeof CreateSideChatRequest.Type;

export const ForkThreadRequest = Schema.Struct({
  ...CreateSideChatRequest.fields,
  kind: Schema.Literals(["fork", "fork_summary"]),
});
export type ForkThreadRequest = typeof ForkThreadRequest.Type;

export const SpawnSubagentRequest = Schema.Struct({
  mode: SubagentMode,
  title: Schema.NonEmptyString,
  prompt: Schema.NonEmptyString,
  modelSelection: Schema.optionalKey(ModelSelection),
  maxDepth: Schema.optionalKey(Depth),
});
export type SpawnSubagentRequest = typeof SpawnSubagentRequest.Type;

export const AssignCrewRequest = Schema.Struct({ captainThreadId: Schema.NullOr(ThreadId) });
export type AssignCrewRequest = typeof AssignCrewRequest.Type;

export const TurnMessageVersion = Schema.Struct({
  id: MessageVersionId,
  threadId: ThreadId,
  turnId: TurnId,
  version: Schema.Int.check(Schema.isGreaterThan(0)),
  content: Schema.String,
  createdAt: Schema.String,
});
export type TurnMessageVersion = typeof TurnMessageVersion.Type;

const verdictFields = {
  filePath: Schema.NonEmptyString,
  contentHash: Schema.NonEmptyString,
  verdict: Schema.Literals(["keep", "accept", "reject", "comment"]),
};
export const HunkVerdict = Schema.Struct({
  ...verdictFields,
  id: HunkVerdictId,
  threadId: ThreadId,
  comment: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type HunkVerdict = typeof HunkVerdict.Type;

export const UpsertHunkVerdictRequest = Schema.Struct({
  ...verdictFields,
  comment: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type UpsertHunkVerdictRequest = typeof UpsertHunkVerdictRequest.Type;
