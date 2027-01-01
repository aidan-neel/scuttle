import { describeApiError, resourceValue, type WorkspaceTarget } from "@scuttle/client-runtime";
import type { ExternalMcpServer, ScheduledTask } from "@scuttle/contracts";
import type { ScheduledTaskId } from "@scuttle/shared/ids";
import { upsertById } from "@/lib/collections.ts";
import { getPlatformApi, subscribePlatformEvents } from "@/lib/platformEvents.ts";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import { perWorkspace, useWorkspaceTarget } from "@/lib/workspaceScope.ts";

const ALL = "all";

const listsFor = perWorkspace((target: WorkspaceTarget) => {
  const schedules = createResourceCache<ReadonlyArray<ScheduledTask>>({
    fetch: async () => (await getPlatformApi(target)).listScheduledTasks(),
    describeError: (error) => describeApiError(error, "Could not load automations."),
  });
  const servers = createResourceCache<ReadonlyArray<ExternalMcpServer>>({
    fetch: async () => (await getPlatformApi(target)).listMcpServers(),
    describeError: (error) => describeApiError(error, "Could not load MCP servers."),
  });

  subscribePlatformEvents((event) => {
    switch (event.kind) {
      case "schedule.updated":
        return schedules.patch(ALL, (tasks) => upsertById(tasks, event.task));
      case "schedule.deleted":
        return schedules.patch(ALL, (tasks) => tasks.filter(({ id }) => id !== event.taskId));
      case "mcpServer.upserted":
        return servers.patch(ALL, (known) => upsertById(known, event.server));
      case "mcpServer.deleted":
        return servers.patch(ALL, (known) => known.filter(({ id }) => id !== event.serverId));
      default:
        return undefined;
    }
  }, target);

  return { schedules, servers };
});

const NO_TASKS: ReadonlyArray<ScheduledTask> = [];
const NO_SERVERS: ReadonlyArray<ExternalMcpServer> = [];

export function useSchedules(enabled: boolean) {
  const target = useWorkspaceTarget();
  const { schedules } = listsFor(target);
  const tasks = resourceValue(useResource(schedules, ALL, { enabled })) ?? NO_TASKS;

  const put = (task: ScheduledTask) =>
    schedules.patch(ALL, (known) => known.map((other) => (other.id === task.id ? task : other)));

  return {
    tasks,
    add: (task: ScheduledTask) => schedules.patch(ALL, (known) => upsertById(known, task)),
    toggle: async (id: ScheduledTaskId, on: boolean) => {
      const before = tasks.find((task) => task.id === id);
      if (before === undefined) return;
      put({ ...before, enabled: on });
      try {
        put(await (await getPlatformApi(target)).updateScheduledTask(id, { enabled: on }));
      } catch {
        put(before);
      }
    },
  };
}

export function useMcpServers(enabled: boolean) {
  const target = useWorkspaceTarget();
  const { servers: cache } = listsFor(target);
  const servers = resourceValue(useResource(cache, ALL, { enabled })) ?? NO_SERVERS;

  const put = (server: ExternalMcpServer) =>
    cache.patch(ALL, (known) => known.map((other) => (other.id === server.id ? server : other)));

  return {
    servers,
    toggle: async (id: ExternalMcpServer["id"], on: boolean) => {
      const before = servers.find((server) => server.id === id);
      if (before === undefined) return;
      put({ ...before, enabled: on });
      try {
        put(await (await getPlatformApi(target)).updateMcpServer(id, { enabled: on }));
      } catch {
        put(before);
      }
    },
  };
}
