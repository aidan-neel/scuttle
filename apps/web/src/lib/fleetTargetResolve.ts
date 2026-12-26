import type { Thread } from "@scuttle/contracts";
import type {
  ResolvedAgent,
  ResolvedThread,
  UnifiedAgentInput,
  UnifiedThreadInput,
} from "./fleetSelectors.ts";

export const liveThreadFor = (threads: readonly Thread[], threadId: string) =>
  threads.find((thread) => thread.id === threadId && thread.remoteThreadId === undefined);

export const pointerFor = (threads: readonly Thread[], threadId: string) =>
  threads.find((thread) => thread.remoteThreadId === threadId);

export const resolveThreadTarget = (
  input: UnifiedThreadInput,
  threadId: string,
  loading: boolean,
): ResolvedThread => {
  const localThread = input.local && liveThreadFor(input.local.state.threads, threadId);
  if (localThread && input.local !== null) {
    return {
      kind: "live",
      location: "local",
      thread: localThread,
      controller: input.local.controller,
      environment: null,
      hostName: null,
      online: true,
    };
  }

  for (const remote of input.remotes) {
    const thread = liveThreadFor(remote.state.threads, threadId);
    if (thread === undefined) continue;
    return {
      kind: "live",
      location: "remote",
      thread,
      controller: remote.controller,
      environment: remote.environment,
      hostName: remote.environment.name,
      online: true,
    };
  }

  const cloudThread = input.cloudThreads.find(
    (thread) => thread.id === threadId && thread.deletedAt === null,
  );
  if (cloudThread !== undefined) {
    const host = input.resolveCloudHost(cloudThread);
    if (host.hostState === "connecting") {
      return {
        kind: "connecting",
        environment: host.environment,
        hostName: host.hostName,
        cloudThread,
      };
    }

    return {
      kind: "offline",
      cloudThread,
      environment: host.environment,
      hostName: host.hostName,
    };
  }

  const pointer = input.local && pointerFor(input.local.state.threads, threadId);
  if (pointer?.environment !== undefined) {
    const host = input.resolveCloudHost({
      environmentId: pointer.environment.id,
      environmentName: pointer.environment.name,
    });
    if (host.hostState === "connecting") {
      return {
        kind: "connecting",
        environment: host.environment ?? pointer.environment,
        hostName: host.hostName,
        cloudThread: null,
      };
    }
    if (host.hostState === "idle") {
      return { kind: "idle", environment: host.environment ?? pointer.environment };
    }
  }

  return loading ? { kind: "loading" } : { kind: "not-found" };
};

export const resolveAgentTarget = (
  input: UnifiedAgentInput,
  agentId: string,
  loading: boolean,
): ResolvedAgent => {
  const cloudAgent = input.cloud.find((agent) => agent.id === agentId && !agent.deletedAt);
  const remoteIds = new Set(
    input.remotes.flatMap((remote) => remote.agents.map((agent) => String(agent.id))),
  );
  const localAgent = input.local?.agents.find((agent) => agent.id === agentId);
  const pointed =
    localAgent?.environment !== undefined && (remoteIds.has(agentId) || cloudAgent !== undefined);
  if (localAgent !== undefined && input.local !== null && !pointed) {
    return {
      kind: "live",
      location: "local",
      agent: localAgent,
      controller: input.local.controller,
      environment: null,
      hostName: null,
      online: true,
    };
  }

  for (const remote of input.remotes) {
    const agent = remote.agents.find((candidate) => candidate.id === agentId);
    if (agent === undefined) continue;
    return {
      kind: "live",
      location: "remote",
      agent,
      controller: remote.controller,
      environment: remote.environment,
      hostName: remote.environment.name,
      online: true,
    };
  }

  if (cloudAgent !== undefined) {
    const host = input.resolveCloudHost(cloudAgent);
    if (host.hostState === "connecting") {
      return {
        kind: "connecting",
        environment: host.environment,
        hostName: host.hostName,
        cloudAgent,
      };
    }

    return {
      kind: "offline",
      cloudAgent,
      environment: host.environment,
      hostName: host.hostName,
    };
  }

  return loading ? { kind: "loading" } : { kind: "not-found" };
};
