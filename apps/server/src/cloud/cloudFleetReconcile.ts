import type { Database } from "bun:sqlite";
import type {
  CloudAgent,
  CloudThread,
  CloudThreadDetailResponse,
  EnvironmentBinding,
  Project,
} from "@scuttle/contracts";
import { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readAgentById } from "../services/agent/agentStore.ts";
import { followSyncedLead } from "../services/environment/remote/followSyncedLead.ts";
import type { EventBus } from "../services/EventBus.ts";
import type { LocalGitProject } from "../services/localGitProjects.ts";
import type { ProjectService } from "../services/ProjectService.ts";
import { readThreadById } from "../services/threadStore.ts";
import { type CloudError, CloudRequestError } from "./cloudErrors.ts";
import type { FleetCache } from "./cloudFleetCache.ts";
import {
  applyAgentMetadata,
  applyThreadMetadata,
  bindingVersion,
  fenceThread,
  materializeCloudAgent,
  materializeCloudThread,
  primaryThread,
  removeLocalAgent,
  removeLocalThread,
} from "./cloudFleetMaterialize.ts";

export const unsupported = (error: CloudError) =>
  error._tag === "CloudRequestError" && error.status === 404;

export const makeReconciler = (
  db: Database,
  bus: EventBus["Service"],
  projects: ProjectService["Service"],
  self: EnvironmentBinding | null,
  local: readonly Project[],
  repos: readonly LocalGitProject[],
  detail: (id: string) => Effect.Effect<CloudThreadDetailResponse, CloudError>,
  cache: Pick<FleetCache, "lastPlace">,
) => {
  const selfId = self?.id ?? null;
  const projectFor = (record: CloudAgent | CloudThread) => {
    const match =
      repos.find((entry) => entry.remote.projectId === record.cloudProjectId)?.project ??
      local.find((p) => !p.environment && !p.folderMissing && p.path === record.cwd);
    if (match) return Effect.succeed(match);

    return projects
      .ensureScratch({})
      .pipe(
        Effect.mapError((error) => new CloudRequestError({ status: 409, detail: error.message })),
      );
  };

  const transaction = <A>(work: () => A) =>
    Effect.try({
      try: db.transaction(work),
      catch: () =>
        new CloudRequestError({
          status: 409,
          detail: "The cloud record conflicts with local data. Refresh the fleet and try again.",
        }),
    });

  /** Saves a synced conversation here and has its last machine let go of it. */
  const materialize = (
    incoming: CloudThreadDetailResponse,
    project: Project,
    lastSummary?: string | null,
  ) => {
    const from = cache.lastPlace(incoming.thread.id);
    const thread = materializeCloudThread(db, incoming, project, lastSummary);
    if (!thread || !from || from.id === selfId) return thread;

    return followSyncedLead(db, { thread, from, fromCwd: from.cwd ?? thread.cwd, self });
  };

  const applyThread = Effect.fn("CloudFleet.applyThread")(function* (
    thread: CloudThread,
    explicit = false,
  ) {
    const version = bindingVersion(db, "threads", thread.id);
    const existing = readThreadById(db, thread.id);
    if (
      existing &&
      thread.environmentId === selfId &&
      version === thread.bindingVersion &&
      Date.parse(thread.updatedAt) > Date.parse(existing.updatedAt)
    ) {
      if (thread.deletedAt) {
        const removed = removeLocalThread(db, thread.id);
        if (removed)
          bus.publishSync({ kind: "thread.deleted", threadId: ThreadId.make(thread.id) });
        return;
      }
      const saved = applyThreadMetadata(db, thread);
      if (saved) bus.publishSync({ kind: "thread.upserted", thread: saved });
      return;
    }
    if (thread.deletedAt || version >= thread.bindingVersion) return;

    if (thread.environmentId !== selfId || (!selfId && !explicit)) {
      if (!version || !thread.environmentId) return;
      const moved = fenceThread(db, thread);
      if (moved) bus.publishSync({ kind: "thread.upserted", thread: moved });
      return;
    }

    const incoming = yield* detail(thread.id);
    if (
      incoming.thread.environmentId !== selfId ||
      incoming.thread.bindingVersion < thread.bindingVersion
    )
      return;

    const project = yield* projectFor(incoming.thread);
    const saved = yield* transaction(() => materialize(incoming, project));
    if (saved) bus.publishSync({ kind: "thread.upserted", thread: saved });
  });

  const applyAgent = Effect.fn("CloudFleet.applyAgent")(function* (
    agent: CloudAgent,
    explicit = false,
  ) {
    const version = bindingVersion(db, "agents", agent.id);
    const existing = readAgentById(db, agent.id);
    if (
      existing &&
      agent.environmentId === selfId &&
      version === agent.bindingVersion &&
      Date.parse(agent.updatedAt) > Date.parse(existing.updatedAt)
    ) {
      if (agent.deletedAt) {
        const removed = removeLocalAgent(db, agent.id);
        if (removed) bus.publishSync({ kind: "agent.deleted", agentId: AgentId.make(agent.id) });
        return;
      }
      const saved = applyAgentMetadata(db, agent);
      if (saved) bus.publishSync({ kind: "agent.upserted", agent: saved });
      return;
    }
    if (agent.deletedAt || version >= agent.bindingVersion) return;

    const remote = agent.environmentId !== selfId || (!selfId && !explicit);
    if (remote && (!version || !agent.environmentId)) return;

    const previous = readAgentById(db, agent.id);
    if (previous && previous.primaryThreadId !== agent.primaryThreadId) {
      return yield* new CloudRequestError({
        status: 409,
        detail: "The agent's primary thread changed. Refresh the fleet.",
      });
    }
    const incoming = yield* detail(agent.primaryThreadId).pipe(
      Effect.catchIf(unsupported, () =>
        Effect.succeed({ thread: primaryThread(agent), turns: [] }),
      ),
    );

    if (remote) {
      const moved = yield* transaction(() => {
        db.query("UPDATE agents SET binding_version=? WHERE id=?").run(
          agent.bindingVersion,
          agent.id,
        );

        return incoming.thread.environmentId === selfId ? null : fenceThread(db, incoming.thread);
      });
      if (moved) bus.publishSync({ kind: "thread.upserted", thread: moved });
      const updated = readAgentById(db, agent.id);
      if (updated) bus.publishSync({ kind: "agent.upserted", agent: updated });
      return;
    }

    if (incoming.thread.environmentId !== selfId) return;
    const project = yield* projectFor(agent);
    const saved = yield* transaction(() => {
      const thread = materialize(incoming, project, agent.lastSummary);
      const profile = materializeCloudAgent(db, agent, project);

      return { thread, profile };
    });
    if (saved.thread) bus.publishSync({ kind: "thread.upserted", thread: saved.thread });
    bus.publishSync({ kind: "agent.upserted", agent: saved.profile });
  });

  return { applyAgent, applyThread };
};
