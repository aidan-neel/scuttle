import type { ActivityItem, ServerPushEvent, Thread } from "@scuttle/contracts";
import { ActivityId, ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";

export const THREAD = ThreadId.make("thread-1");
export const TURN = TurnId.make("turn-1");
export const STARTED = "2026-12-04T10:00:00.000Z";
export const NOW = "2026-12-04T10:00:30.000Z";

export const thread = (status: Thread["status"]): Thread => ({
  id: THREAD,
  projectId: ProjectId.make("project-1"),
  projectName: "scuttle",
  title: "Bench rerun",
  runtime: "local",
  branch: "main",
  cwd: "/repo",
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "opus" },
  runtimeMode: "auto",
  interactionMode: "default",
  status,
  createdAt: STARTED,
  updatedAt: STARTED,
});

export const running = thread({ kind: "running", startedAt: STARTED, phase: "thinking" });

export const activity = (overrides: Partial<ActivityItem> = {}): ActivityItem => ({
  id: ActivityId.make("activity-1"),
  turnId: TURN,
  threadId: THREAD,
  kind: "command",
  label: "Ran tests",
  activeLabel: "Run the unit tests",
  detail: "bun test --filter live",
  status: "running",
  startedAt: "2026-12-04T10:00:05.000Z",
  ...overrides,
});

export const makeBus = () => {
  const listeners = new Set<(event: ServerPushEvent) => void>();
  const published: Array<ServerPushEvent> = [];
  return {
    published,
    publishSync: (event: ServerPushEvent) => {
      published.push(event);
      for (const listener of listeners) listener(event);
    },
    subscribe: (listener: (event: ServerPushEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

export const livePushes = (events: ReadonlyArray<ServerPushEvent>) =>
  events.flatMap((event) => (event.kind === "thread.live" ? [event.live] : []));
