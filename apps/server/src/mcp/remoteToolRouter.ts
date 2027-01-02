import { messageSender } from "../services/messageDirectory.ts";
import { EnvironmentId, RemoteToolName, type RemoteCaller } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import { readDelegationByChildThreadId } from "../services/agent/agentWorkStore.ts";
import {
  makeOutboundDelegations,
  rejected,
} from "../services/environment/remote/outboundDelegations.ts";
import { readRemoteDelegationById } from "../services/environment/remote/remoteDelegationStore.ts";
import { decodeDelegateTaskArgs } from "./delegateTaskArgs.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import { WaitArgs } from "./threadOrchestrationArgs.ts";

const decodeEnvironment = Schema.decodeUnknownSync(EnvironmentId);
const isRemoteTool = Schema.is(RemoteToolName);
const isObject = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
const decodeCapabilities = Schema.decodeUnknownSync(
  Schema.Struct({
    providerId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
    modelQuery: Schema.optionalKey(Schema.String),
    includeUnavailable: Schema.optionalKey(Schema.Boolean),
  }),
);
const decodeWait = Schema.decodeUnknownSync(WaitArgs);
const decodeCancel = Schema.decodeUnknownSync(
  Schema.Struct({ reason: Schema.optionalKey(Schema.String) }),
);

const withLink = (env: EnvironmentId, entry: unknown) => {
  if (!isObject(entry)) return entry;
  const id = entry.primaryThreadId ?? entry.threadId ?? entry.id;
  if (typeof id !== "string") return entry;
  const label = entry.key ?? entry.title ?? entry.name;
  const title = typeof label === "string" ? label : id;

  return { ...entry, link: formatThreadLink(title, id, env) };
};

const remoteLinks = (env: EnvironmentId, result: unknown) => {
  if (!isObject(result)) return result;
  if (Array.isArray(result.agents))
    return { ...result, agents: result.agents.map((row) => withLink(env, row)) };
  if (isObject(result.agent)) return { ...result, agent: withLink(env, result.agent) };
  if (Array.isArray(result.threads))
    return { ...result, threads: result.threads.map((row) => withLink(env, row)) };
  if (Array.isArray(result.matches))
    return { ...result, matches: result.matches.map((row) => withLink(env, row)) };

  return withLink(env, result);
};

const handled = (result: unknown) => ({ handled: true as const, result });
const local = { handled: false } as const;

export const makeRemoteToolRouter = Effect.gen(function* () {
  const tasks = yield* makeOutboundDelegations;
  const { db, client, transport } = tasks;

  const forward = Effect.fn("RemoteToolRouter.forward")(function* (
    env: EnvironmentId,
    caller: RemoteCaller,
    tool: RemoteToolName,
    args: Record<string, unknown>,
  ) {
    if (tool.startsWith("scuttle_worktree_")) {
      const field = tool === "scuttle_worktree_list" ? "projectId" : "threadId";
      if (!args[field])
        return yield* rejected(`${tool} on a linked environment requires ${field}.`);
    }

    const wait = tool === "scuttle_thread_wait" ? decodeWait(args) : null;
    const end = Date.now() + (wait?.timeoutMs ?? 30_000);
    for (;;) {
      const chunk = Math.max(0, Math.min(90_000, end - Date.now()));
      const result = yield* client.orchestrate(env, {
        caller,
        tool,
        args: wait ? { ...wait, timeoutMs: chunk } : args,
      });
      if (result.kind === "error") return yield* rejected(result.message);
      const value = result.result;
      if (wait && isObject(value) && value.timedOut === true && Date.now() < end) continue;

      return handled(
        tool.startsWith("scuttle_thread_") || tool.startsWith("scuttle_agent_")
          ? remoteLinks(env, value)
          : value,
      );
    }
  });

  const routeTask = Effect.fn("RemoteToolRouter.routeTask")(function* (
    name: RemoteToolName,
    args: Record<string, unknown>,
    session: McpSessionContext,
    env: EnvironmentId | null,
  ) {
    const id =
      args.delegationId ??
      (name === "scuttle_task_status" && typeof args.childThreadId === "string"
        ? readDelegationByChildThreadId(db, args.childThreadId)?.id
        : undefined);
    const task = typeof id === "string" ? readRemoteDelegationById(db, id) : null;
    if (!task) return local;
    if (
      task.parentThreadId !== session.threadId ||
      (env && env !== task.remote.environment.id) ||
      (args.childThreadId !== undefined && args.childThreadId !== task.childThreadId)
    ) {
      return yield* rejected(
        "This remote task does not belong to the calling thread or environment.",
      );
    }
    switch (name) {
      case "scuttle_task_status":
        return handled(yield* tasks.getRemoteTaskStatus(task));
      case "scuttle_task_cancel": {
        const canceled = yield* tasks.cancelRemoteTask(task, decodeCancel(args).reason);
        return handled({ delegationId: canceled.id, status: canceled.status });
      }
      case "scuttle_task_message":
        return handled(yield* tasks.messageRemoteTask(session, task, args));
      case "scuttle_task_steer":
        return handled(yield* tasks.steerRemoteTask(session, task, args));
      case "scuttle_task_approve":
        return handled(yield* tasks.approveRemoteTask(session, task, args));
      case "scuttle_task_answer":
        return handled(yield* tasks.answerRemoteTask(session, task, args));
    }
    return local;
  });

  return Effect.fn("RemoteToolRouter.route")(function* (
    name: string,
    raw: Record<string, unknown>,
    session: McpSessionContext,
  ) {
    // Agent create checks the calling agent and forwards through its MCP extension.
    if (name === "scuttle_agent_create" || name === "scuttle_dev_server_tunnel") return local;
    const { environmentId, ...args } = raw;
    const bound =
      name === "scuttle_delegate_task" &&
      environmentId == null &&
      typeof args.projectId === "string"
        ? db
            .query<{ environment_id: string; path: string; is_scratch: number }, [string]>(
              "SELECT environment_id,path,is_scratch FROM projects WHERE id = ? AND environment_id IS NOT NULL",
            )
            .get(args.projectId)
        : null;
    const destination = bound?.environment_id ?? environmentId;
    const env = destination == null ? null : decodeEnvironment(destination);

    if (name.startsWith("scuttle_task_") && isRemoteTool(name)) {
      const routed = yield* routeTask(name, args, session, env);
      if (routed.handled) return routed;
    }

    if (!env || env === (yield* transport.selfId())) return local;
    if (name === "scuttle_delegate_task") {
      if (bound) {
        delete args.projectId;
        delete args.cwd;
        if (bound.is_scratch) args.scratch = true;
        else args.cwd = bound.path;
      }
      const input = { ...decodeDelegateTaskArgs(args), environmentId: env };
      const result = yield* tasks.startRemoteDelegation(session, input);

      return result ? handled(result) : local;
    }
    if (name === "scuttle_capabilities") {
      const caller = yield* tasks.callerFor(session);
      return handled(
        yield* client.getCapabilities(env, {
          ...decodeCapabilities(args),
          callerProviderKind: caller.providerKind,
        }),
      );
    }
    if (!isRemoteTool(name)) {
      return yield* rejected(
        `${name} does not support environmentId. Use scuttle_capabilities, scuttle_delegate_task, or ${RemoteToolName.literals.join(", ")}.`,
      );
    }
    if (name === "scuttle_project_create" && session.delegationId) {
      return yield* rejected(
        "A delegated worker cannot create projects. Ask the parent thread to create it.",
      );
    }

    const caller = yield* tasks.callerFor(session);
    const sender =
      name === "scuttle_agent_message" || name === "scuttle_agent_read"
        ? messageSender(db, session.threadId, true)
        : null;
    return yield* forward(env, sender ? { ...caller, sender } : caller, name, args);
  });
});
