import { omitUndefined } from "@scuttle/shared/object";
import {
  IsoTimestamp,
  ModelPerfQueryInput,
  type ModelPerfRun,
  type ModelPerformanceSummary,
  RateModelRunInput,
  ScuttleVizSpec,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { errorMessage } from "../providers/guards.ts";
import type { AskUserResult } from "../services/threadServiceTypes.ts";
import type { McpSessionContext, McpSessionRegistry } from "./McpSessionRegistry.ts";
import {
  decodeDelegateTaskArgs,
  type DelegateSeatsMcpInput,
  type DelegateTaskMcpInput,
  wantsSeats,
} from "./delegateTaskArgs.ts";
import type {
  DelegateSeatsMcpResult,
  DelegateTaskMcpResult,
  TaskStatusMcpResult,
} from "./delegationMcpTypes.ts";
import { createMcpHttpHandler, jsonRpcError, UnknownToolError } from "./mcpHttpTransport.ts";
import { type McpReadCache, mcpReadToolCacheKey } from "./mcpReadCache.ts";
import { listedMcpToolNames, listedMcpTools } from "./mcpToolDefs.ts";
import { CAPTAIN_STATUS_TOOL } from "./captainMcpTools.ts";
import {
  decodeToolCallArgs,
  listSessionTools,
  searchTools,
  sessionKind,
  TOOL_CALL_NAME,
  TOOL_SEARCH_NAME,
} from "./sessionTools.ts";

type MaybePromise<T> = Promise<T> | T;

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const PosInt = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1));
const NonNegInt = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

const CapabilitiesArgsSchema = Schema.Struct({
  category: Schema.optionalKey(Schema.String),
  providerId: Schema.optionalKey(NonEmpty),
  modelQuery: Schema.optionalKey(Schema.String),
  includeUnavailable: Schema.optionalKey(Schema.Boolean),
});
const TaskStatusArgsSchema = Schema.Struct({
  delegationId: Schema.optionalKey(NonEmpty),
  childThreadId: Schema.optionalKey(NonEmpty),
});
const TaskCancelArgsSchema = Schema.Struct({
  delegationId: NonEmpty,
  reason: Schema.optionalKey(Schema.String),
});
const ThreadListArgsSchema = Schema.Struct({
  projectId: Schema.optionalKey(NonEmpty),
  allProjects: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(PosInt),
  cursor: Schema.optionalKey(NonEmpty),
  since: Schema.optionalKey(IsoTimestamp),
  until: Schema.optionalKey(IsoTimestamp),
  threadRole: Schema.optionalKey(Schema.Literals(["agent-primary", "worker", "thread"])),
  agentId: Schema.optionalKey(NonEmpty),
  archived: Schema.optionalKey(Schema.Literals(["all", "active", "only"])),
  query: Schema.optionalKey(Schema.String),
});
const ThreadReadArgsSchema = Schema.Struct({
  threadId: NonEmpty,
  turnLimit: Schema.optionalKey(PosInt),
  compact: Schema.optionalKey(Schema.Boolean),
  includeActivities: Schema.optionalKey(Schema.Literals(["none", "summary"])),
  view: Schema.optionalKey(Schema.Literals(["messages", "activity"])),
  beforePosition: Schema.optionalKey(NonNegInt),
  afterPosition: Schema.optionalKey(
    Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(-1)),
  ),
  maxCharsPerTurn: Schema.optionalKey(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(200),
      Schema.isLessThanOrEqualTo(40_000),
    ),
  ),
  turnId: Schema.optionalKey(NonEmpty),
  textOffset: Schema.optionalKey(NonNegInt),
});
const AskUserQuestionArgsSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  header: Schema.optionalKey(Schema.String),
  question: NonEmpty,
  options: Schema.Array(
    Schema.Struct({
      label: NonEmpty,
      description: Schema.optionalKey(Schema.String),
    }),
  ).check(Schema.isMinLength(2), Schema.isMaxLength(6)),
  multiSelect: Schema.optionalKey(Schema.Boolean),
  allowCustom: Schema.optionalKey(Schema.Boolean),
});
const AskUserArgsSchema = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  questions: Schema.Array(AskUserQuestionArgsSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(4),
  ),
});

interface RenderVizResult {
  readonly vizId: string;
  readonly title: string;
  readonly mode: ScuttleVizSpec["mode"];
  readonly threadId: string;
  readonly createdAt?: string | undefined;
}
interface UpdateVizInput {
  readonly vizId: string;
  readonly title?: string | undefined;
  readonly spec?: ScuttleVizSpec | undefined;
}
interface UpdateVizResult {
  readonly vizId: string;
  readonly title: string;
  readonly updatedAt?: string | undefined;
}
interface CapabilitiesResult {
  readonly providers: ReadonlyArray<unknown>;
  readonly unavailableProviders?: ReadonlyArray<unknown> | undefined;
  readonly performanceHighlights?: ReadonlyArray<string> | undefined;
}
type TaskStatusQueryInput = typeof TaskStatusArgsSchema.Type;
type CancelTaskMcpInput = typeof TaskCancelArgsSchema.Type;
type ListThreadsMcpInput = typeof ThreadListArgsSchema.Type;
type ReadThreadMcpInput = typeof ThreadReadArgsSchema.Type;
type AskUserMcpInput = typeof AskUserArgsSchema.Type;
export interface ScuttleMcpDeps {
  readonly checkAutomation?: (
    threadId: string,
    name: string,
    args: Record<string, unknown>,
  ) => void;
  readonly renderViz: (
    session: McpSessionContext,
    spec: ScuttleVizSpec,
  ) => MaybePromise<RenderVizResult>;
  readonly updateViz: (
    session: McpSessionContext,
    input: UpdateVizInput,
  ) => MaybePromise<UpdateVizResult>;
  readonly recordPerf: (
    session: McpSessionContext,
    input: RateModelRunInput,
  ) => MaybePromise<ModelPerfRun>;
  readonly queryPerf: (
    session: McpSessionContext,
    input: ModelPerfQueryInput,
  ) => MaybePromise<ModelPerformanceSummary>;
  readonly isPerfTrackingEnabled?: () => boolean;
  readonly isCaptain?: (threadId: string) => boolean;
  readonly getCapabilities: (
    session: McpSessionContext,
    input: typeof CapabilitiesArgsSchema.Type,
  ) => MaybePromise<CapabilitiesResult>;
  readonly delegateTask: (
    session: McpSessionContext,
    input: DelegateTaskMcpInput,
  ) => MaybePromise<DelegateTaskMcpResult>;
  readonly delegateSeats: (
    session: McpSessionContext,
    input: DelegateSeatsMcpInput,
  ) => MaybePromise<DelegateSeatsMcpResult>;
  readonly getTaskStatus: (
    session: McpSessionContext,
    input: TaskStatusQueryInput,
  ) => MaybePromise<TaskStatusMcpResult>;
  readonly cancelTask: (
    session: McpSessionContext,
    input: CancelTaskMcpInput,
  ) => MaybePromise<{ readonly delegationId: string; readonly status: string }>;
  readonly listThreads: (
    session: McpSessionContext,
    input: ListThreadsMcpInput,
  ) => MaybePromise<unknown>;
  readonly readThread: (
    session: McpSessionContext,
    input: ReadThreadMcpInput,
  ) => MaybePromise<unknown>;
  readonly askUser: (
    session: McpSessionContext,
    input: AskUserMcpInput,
    options: { readonly signal?: AbortSignal },
  ) => MaybePromise<AskUserResult>;
  readonly startWorkerOnce?: (
    session: McpSessionContext,
    args: Record<string, unknown>,
    start: () => Promise<unknown>,
  ) => Promise<unknown>;
  readonly routeRemote?: ScuttleMcpDeps["dispatchExtension"];
  readonly dispatchExtension?: (
    name: string,
    args: Record<string, unknown>,
    session: McpSessionContext,
  ) => Promise<{ readonly handled: true; readonly result: unknown } | { readonly handled: false }>;
  readonly readCache?: McpReadCache | undefined;
}

interface ScuttleMcpServerOptions {
  readonly registry: McpSessionRegistry;
  readonly deps: ScuttleMcpDeps;
}

const UpdateVizArgsSchema = Schema.Struct({
  vizId: NonEmpty,
  title: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  spec: Schema.optionalKey(Schema.Unknown),
});

const decodeCapabilitiesArgs = Schema.decodeUnknownSync(CapabilitiesArgsSchema);
const decodeTaskStatusArgs = Schema.decodeUnknownSync(TaskStatusArgsSchema);
const decodeTaskCancelArgs = Schema.decodeUnknownSync(TaskCancelArgsSchema);
const decodeThreadListArgs = Schema.decodeUnknownSync(ThreadListArgsSchema);
const decodeThreadReadArgs = Schema.decodeUnknownSync(ThreadReadArgsSchema);
const decodeAskUserArgs = Schema.decodeUnknownSync(AskUserArgsSchema);
const decodeUpdateVizArgs = Schema.decodeUnknownSync(UpdateVizArgsSchema);
const decodeVizSpec = Schema.decodeUnknownSync(ScuttleVizSpec);
const decodeRateModelRun = Schema.decodeUnknownSync(RateModelRunInput);
const decodeModelPerfQuery = Schema.decodeUnknownSync(ModelPerfQueryInput);

const decodeVizSpecWithHint = (raw: unknown): ScuttleVizSpec => {
  try {
    return decodeVizSpec(raw);
  } catch (error) {
    throw new Error(
      `Invalid ScuttleVizSpec: ${errorMessage(error)}. Use mode: "structured" with title and blocks/tabs (using semantic tones: neutral, primary, success, warning, danger), or mode: "sandbox" with title and html.`,
    );
  }
};

const listedTools = (deps: ScuttleMcpDeps) =>
  listedMcpTools(deps.isPerfTrackingEnabled?.() !== false);

// A session can outlive a demotion.
const toolSession = (deps: ScuttleMcpDeps, session: McpSessionContext) =>
  session.agentKind && deps.isCaptain?.(session.threadId) === false
    ? { ...session, agentKind: undefined }
    : session;

const listedToolNames = (deps: ScuttleMcpDeps) =>
  listedMcpToolNames(deps.isPerfTrackingEnabled?.() !== false);

const assertPerfTrackingEnabled = (deps: ScuttleMcpDeps): void => {
  if (deps.isPerfTrackingEnabled?.() === false) {
    throw new Error("Performance tracking is disabled in Scuttle settings.");
  }
};

export const executeMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: ScuttleMcpDeps,
  signal?: AbortSignal,
): Promise<unknown> => {
  deps.checkAutomation?.(session.threadId, name, args);
  const start = () => runMcpTool(name, args, session, deps, signal);
  return name === "scuttle_delegate_task" && deps.startWorkerOnce
    ? await deps.startWorkerOnce(session, args, start)
    : await start();
};

const runMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: ScuttleMcpDeps,
  signal?: AbortSignal,
): Promise<unknown> => {
  if (name.startsWith("scuttle_self_dev_") && args.environmentId != null) {
    throw new Error("Live self-development requires the calling thread's local checkout.");
  }
  if (
    deps.routeRemote &&
    (args.environmentId != null ||
      (name === "scuttle_delegate_task" && typeof args.projectId === "string") ||
      name.startsWith("scuttle_task_"))
  ) {
    const routed = await deps.routeRemote(name, args, session);
    if (routed.handled) return routed.result;
    if (name === "scuttle_project_list" && args.environmentId != null)
      args = { ...args, environmentId: null };
  }

  switch (name) {
    case "scuttle_viz_render": {
      const rawSpec = "spec" in args && args.spec !== undefined ? args.spec : args;
      return await deps.renderViz(session, decodeVizSpecWithHint(rawSpec));
    }
    case "scuttle_viz_update": {
      const parsed = decodeUpdateVizArgs(args);
      if (parsed.title === undefined && parsed.spec === undefined) {
        throw new Error("scuttle_viz_update requires at least one of 'title' or 'spec'.");
      }
      const spec = parsed.spec !== undefined ? decodeVizSpecWithHint(parsed.spec) : undefined;
      return await deps.updateViz(session, {
        vizId: parsed.vizId,
        ...omitUndefined({ title: parsed.title, spec }),
      });
    }
    case "scuttle_perf_record": {
      assertPerfTrackingEnabled(deps);
      const hasLookup =
        args.runId !== undefined ||
        args.turnId !== undefined ||
        args.delegationId !== undefined ||
        args.threadId !== undefined;
      const enriched: Record<string, unknown> = hasLookup
        ? args
        : {
            ...args,
            threadId: session.threadId,
            ...omitUndefined({ delegationId: session.delegationId }),
            ...(session.providerId !== undefined && args.providerId === undefined
              ? { providerId: session.providerId }
              : {}),
          };
      return await deps.recordPerf(session, decodeRateModelRun(enriched));
    }
    case "scuttle_perf_query":
      assertPerfTrackingEnabled(deps);
      return await deps.queryPerf(session, decodeModelPerfQuery(args));
    case "scuttle_capabilities":
      return await deps.getCapabilities(session, decodeCapabilitiesArgs(args));
    case "scuttle_delegate_task": {
      const input = decodeDelegateTaskArgs(args);
      return wantsSeats(input)
        ? await deps.delegateSeats(session, input)
        : await deps.delegateTask(session, input);
    }
    case "scuttle_task_status": {
      const input = decodeTaskStatusArgs(args);
      if (input.delegationId === undefined && input.childThreadId === undefined) {
        throw new Error("scuttle_task_status requires 'delegationId' or 'childThreadId'.");
      }
      return await deps.getTaskStatus(session, input);
    }
    case "scuttle_task_cancel":
      return await deps.cancelTask(session, decodeTaskCancelArgs(args));
    case "scuttle_thread_list":
      return await deps.listThreads(session, decodeThreadListArgs(args));
    case "scuttle_thread_read": {
      const input = decodeThreadReadArgs(args);
      if (input.beforePosition !== undefined && input.afterPosition !== undefined) {
        throw new Error("Pass either `beforePosition` or `afterPosition`, not both.");
      }
      if (
        input.turnId !== undefined &&
        (input.beforePosition !== undefined || input.afterPosition !== undefined)
      ) {
        throw new Error("`turnId` cannot be combined with `beforePosition` or `afterPosition`.");
      }
      if (input.textOffset !== undefined && input.turnId === undefined) {
        throw new Error("`textOffset` requires `turnId`.");
      }
      return await deps.readThread(session, input);
    }
    case "scuttle_ask_user":
      if ((args.ask !== undefined || args.kind !== undefined) && deps.dispatchExtension) {
        const ext = await deps.dispatchExtension(name, args, session);
        if (ext.handled) return ext.result;
      }
      return await deps.askUser(session, decodeAskUserArgs(args), omitUndefined({ signal }));
    case TOOL_SEARCH_NAME: {
      const kind = sessionKind(toolSession(deps, session));
      const catalog = listedTools(deps);
      return searchTools(
        kind === "lead" || kind === "orchestrator"
          ? catalog
          : catalog.filter((tool) => tool.name !== CAPTAIN_STATUS_TOOL),
        args,
      );
    }
    case TOOL_CALL_NAME: {
      const call = decodeToolCallArgs(args);
      if (!listedToolNames(deps).has(call.name)) {
        throw new Error(
          `Unknown Scuttle tool "${call.name}". Find the exact name with scuttle_tool_search.`,
        );
      }
      return await executeMcpTool(call.name, call.arguments ?? {}, session, deps, signal);
    }
    default: {
      if (deps.dispatchExtension) {
        const ext = await deps.dispatchExtension(name, args, session);
        if (ext.handled) return ext.result;
      }
      throw new UnknownToolError(name);
    }
  }
};

export const createScuttleMcpHandler = (
  options: ScuttleMcpServerOptions,
): ((req: Request) => Promise<Response>) => {
  const { registry, deps } = options;
  const { readCache } = deps;
  const cacheKey = (name: string, args: Record<string, unknown>, session: McpSessionContext) =>
    mcpReadToolCacheKey({
      tool: name,
      cache: deps.routeRemote ? readCache : undefined,
      args,
      session,
      perfTrackingEnabled: deps.isPerfTrackingEnabled?.() !== false,
    });
  const listToolsJsonCache = new Map<string, string>();
  const listToolsJson = (session: McpSessionContext): string => {
    const perfTrackingEnabled = deps.isPerfTrackingEnabled?.() !== false;
    const current = toolSession(deps, session);
    const key = `${sessionKind(current)}\u0000${perfTrackingEnabled ? "perf" : "plain"}`;
    let json = listToolsJsonCache.get(key);
    if (json === undefined) {
      json = JSON.stringify({
        tools: listSessionTools(listedMcpTools(perfTrackingEnabled), current),
      });
      listToolsJsonCache.set(key, json);
    }
    return json;
  };

  return createMcpHttpHandler<McpSessionContext>({
    serverName: "scuttle",
    authorize: (req) =>
      registry.verifyAuthorization(req.headers.get("authorization")) ??
      jsonRpcError(null, -32001, "Unauthorized: missing or invalid Bearer token.", 401),
    listTools: (session) => listSessionTools(listedTools(deps), toolSession(deps, session)),
    listToolsJson,
    callTool: (name, args, session, signal) => executeMcpTool(name, args, session, deps, signal),
    ...(readCache === undefined
      ? {}
      : {
          toolResultCache: {
            lookup: (name, args, session) => {
              const key = cacheKey(name, args, session);
              return key === null ? null : readCache.lookup(key);
            },
            store: (name, args, session, resultJson) => {
              const key = cacheKey(name, args, session);
              if (key !== null) readCache.store(key, resultJson);
            },
          },
        }),
  });
};
