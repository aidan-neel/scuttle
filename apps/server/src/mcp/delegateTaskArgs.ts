import {
  AgentDelegationKind,
  AgentModelRole,
  BuiltInAgentModelRole,
  EffortLevel,
  EnvironmentChoice,
  WorkspacePath,
  isMultiSeatRole,
  type MultiSeatRole,
  ThreadRuntime,
  WorkerRuntimeMode,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

const DelegateTaskArgsSchema = Schema.Struct({
  environmentId: Schema.optionalKey(EnvironmentChoice),
  projectId: Schema.optionalKey(NonEmpty),
  cwd: Schema.optionalKey(WorkspacePath),
  scratch: Schema.optionalKey(Schema.Boolean),
  title: NonEmpty,
  brief: NonEmpty,
  runtime: Schema.optionalKey(ThreadRuntime),
  runtimeMode: Schema.optionalKey(WorkerRuntimeMode),
  providerId: Schema.optionalKey(NonEmpty),
  model: Schema.optionalKey(NonEmpty),
  effort: Schema.optionalKey(EffortLevel),
  helperModels: Schema.optionalKey(Schema.Literal("off")),
  role: Schema.optionalKey(AgentModelRole),
  kind: Schema.optionalKey(AgentDelegationKind),
  branch: Schema.optionalKey(NonEmpty),
  headBranch: Schema.optionalKey(NonEmpty),
  shareWorktreeWith: Schema.optionalKey(NonEmpty),
  issueId: Schema.optionalKey(NonEmpty),
  allowSecondWorker: Schema.optionalKey(Schema.Boolean),
});
export type DelegateTaskMcpInput = typeof DelegateTaskArgsSchema.Type;
export type DelegateSeatsMcpInput = DelegateTaskMcpInput & { readonly role: MultiSeatRole };

const LITERAL_ARGS = [
  {
    name: "role",
    allowed: [...BuiltInAgentModelRole.literals, "custom:<name>"],
    is: Schema.is(AgentModelRole),
  },
  { name: "kind", allowed: AgentDelegationKind.literals, is: Schema.is(AgentDelegationKind) },
  { name: "runtimeMode", allowed: WorkerRuntimeMode.literals, is: Schema.is(WorkerRuntimeMode) },
] as const;

export const decodeDelegateTaskArgs = (args: Record<string, unknown>): DelegateTaskMcpInput => {
  for (const { name, allowed, is } of LITERAL_ARGS) {
    const value = args[name];
    if (value === undefined || is(value)) continue;
    throw new Error(
      `Invalid ${name} ${JSON.stringify(value)}. Allowed values: ${allowed.join(", ")}.`,
    );
  }
  return Schema.decodeUnknownSync(DelegateTaskArgsSchema)(args);
};

export const wantsSeats = (input: DelegateTaskMcpInput): input is DelegateSeatsMcpInput =>
  isMultiSeatRole(input.role) && input.providerId === undefined && input.model === undefined;
