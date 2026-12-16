import {
  InteractionMode,
  EnvironmentChoice,
  IsoTimestamp,
  ModelSelection,
  RuntimeMode,
  THREAD_TITLE_MAX_LENGTH,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const NonBlank = Schema.String.check(Schema.isPattern(/\S/));
const ClientRequestId = Schema.String.check(Schema.isBetweenLength(1, 200));
export const OutputSchema = Schema.Record(Schema.String, Schema.Unknown);
const Message = NonBlank.check(Schema.isMaxLength(120_000));

export const WorkspaceStrategy = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("root") }),
  Schema.Struct({
    kind: Schema.Literal("worktree"),
    baseRef: Schema.optionalKey(NonBlank),
    startFromOrigin: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ kind: Schema.Literal("existing_worktree"), worktreePath: NonBlank }),
]);
export type WorkspaceStrategy = typeof WorkspaceStrategy.Type;

export const LaunchArgs = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentChoice),
  projectId: Schema.optionalKey(NonBlank),
  scratch: Schema.optionalKey(Schema.Boolean),
  title: Schema.optionalKey(NonBlank.check(Schema.isMaxLength(THREAD_TITLE_MAX_LENGTH))),
  message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120_000))),
  modelSelection: Schema.optionalKey(ModelSelection),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  interactionMode: Schema.optionalKey(InteractionMode),
  workspaceStrategy: Schema.optionalKey(WorkspaceStrategy),
  outputSchema: Schema.optionalKey(OutputSchema),
  clientRequestId: Schema.optionalKey(ClientRequestId),
});
export type LaunchArgs = typeof LaunchArgs.Type;

export const SendArgs = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentChoice),
  threadId: NonBlank,
  message: Message,
  mode: Schema.optionalKey(Schema.Literals(["auto", "queue", "steer", "restart"])),
  freshContext: Schema.optionalKey(Schema.Boolean),
  outputSchema: Schema.optionalKey(OutputSchema),
  clientRequestId: Schema.optionalKey(ClientRequestId),
});
export type SendArgs = typeof SendArgs.Type;

export const WaitArgs = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentChoice),
  threadId: NonBlank,
  turnId: Schema.optionalKey(NonBlank),
  timeoutMs: Schema.optionalKey(
    Schema.Finite.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 300_000 })),
  ),
});
export type WaitArgs = typeof WaitArgs.Type;

export const InterruptArgs = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentChoice),
  threadId: NonBlank,
  turnId: Schema.optionalKey(NonBlank),
});
export type InterruptArgs = typeof InterruptArgs.Type;

export const SubmitOutputArgs = Schema.Struct({
  json: Schema.String.check(Schema.isMaxLength(200_000)),
});

export const SearchArgs = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentChoice),
  query: NonBlank.check(Schema.isMaxLength(500)),
  projectId: Schema.optionalKey(NonBlank),
  allProjects: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(
    Schema.Finite.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 50 })),
  ),
  since: Schema.optionalKey(IsoTimestamp),
  until: Schema.optionalKey(IsoTimestamp),
  source: Schema.optionalKey(Schema.Literals(["user", "assistant", "title"])),
  threadRole: Schema.optionalKey(Schema.Literals(["agent-primary", "worker", "thread"])),
  agentId: Schema.optionalKey(NonBlank),
  maxMatchesPerThread: Schema.optionalKey(
    Schema.Finite.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 5 })),
  ),
});
export type SearchArgs = typeof SearchArgs.Type;

export const PromoteArgs = Schema.Struct({
  threadId: NonBlank,
  name: Schema.optionalKey(NonBlank.check(Schema.isMaxLength(120))),
  purpose: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(400))),
  seedFromHistory: Schema.optionalKey(Schema.Boolean),
});
export type PromoteArgs = typeof PromoteArgs.Type;
