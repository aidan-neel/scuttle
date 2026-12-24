import type {
  InteractionMode,
  ModelSelection,
  Project,
  PromptChips,
  RuntimeMode,
  ThreadDetail,
  ThreadRuntime,
} from "@scuttle/contracts";
import { ProjectId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { useSyncExternalStore } from "react";

export interface PendingThreadEntry {
  readonly id: ThreadId;
  readonly detail: ThreadDetail;
  readonly error: string | null;
}

const entries = new Map<string, PendingThreadEntry>();
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Stands in for the scratch project until the server has created it. */
export const PENDING_PROJECT_ID = ProjectId.make("pending-project");

export const isPendingThreadId = (id: string): boolean => id.startsWith("pending-");

export const pendingTitleFromPrompt = (prompt: string): string => {
  const firstLine = prompt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "New thread";
  return firstLine.length > 64 ? `${firstLine.slice(0, 63).trimEnd()}…` : firstLine;
};

export const buildPendingThreadDetail = (input: {
  readonly prompt: string;
  readonly promptChips?: PromptChips | undefined;
  readonly modelSelection: ModelSelection;
  readonly project: Project | null;
  readonly runtime: ThreadRuntime;
  readonly branch: string;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: InteractionMode;
}): ThreadDetail => {
  const now = new Date().toISOString();
  const threadId = ThreadId.make(`pending-${crypto.randomUUID()}`);
  const projectId = input.project?.id ?? PENDING_PROJECT_ID;

  return {
    thread: {
      id: threadId,
      projectId,
      projectName: input.project?.name ?? "No project",
      title: pendingTitleFromPrompt(input.prompt),
      runtime: input.runtime,
      branch: input.branch,
      cwd: input.project?.path ?? "",
      modelSelection: input.modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      status: { kind: "running", startedAt: now, phase: "thinking" },
      createdAt: now,
      updatedAt: now,
    },
    turns: [
      {
        id: TurnId.make(`pending-turn-${crypto.randomUUID()}`),
        threadId,
        origin: "user",
        userMessage: input.prompt,
        ...(input.promptChips && input.promptChips.length > 0
          ? { promptChips: input.promptChips }
          : {}),
        assistantMessage: "",
        thinkingText: "",
        status: "running",
        startedAt: now,
        modelSelection: input.modelSelection,
        activities: [],
        approvals: [],
      },
    ],
  };
};

export const startPendingThread = (detail: ThreadDetail): ThreadId => {
  entries.set(detail.thread.id, { id: detail.thread.id, detail, error: null });
  emit();
  return detail.thread.id;
};

export const failPendingThread = (id: string, message: string): void => {
  const current = entries.get(id);
  if (current === undefined) return;
  entries.set(id, { ...current, error: message });
  emit();
};

export const clearPendingThread = (id: string): void => {
  if (!entries.delete(id)) return;
  emit();
};

export const getPendingThread = (id: string): PendingThreadEntry | null => entries.get(id) ?? null;

export const usePendingThread = (id: string): PendingThreadEntry | null =>
  useSyncExternalStore(
    subscribe,
    () => entries.get(id) ?? null,
    () => null,
  );
