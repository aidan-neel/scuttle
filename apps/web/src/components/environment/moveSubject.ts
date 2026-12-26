import type { WorkspaceTarget } from "@scuttle/client-runtime";
import {
  type Agent,
  type CloudAgent,
  type CloudThread,
  EnvironmentId,
  LOCAL_ENVIRONMENT_LABEL,
  type Thread,
} from "@scuttle/contracts";
import type { useFleet } from "@/lib/fleet.tsx";
import { LOCAL } from "@/lib/workspaceScope.ts";

export type MoveSubject =
  | { readonly kind: "thread"; readonly thread: Thread; readonly environmentId?: string | null }
  | {
      readonly kind: "bot";
      readonly agent: Agent;
      readonly thread: Thread;
      readonly environmentId?: string | null;
    }
  | { readonly kind: "cloud-thread"; readonly thread: CloudThread }
  | { readonly kind: "cloud-agent"; readonly agent: CloudAgent };

export type LiveMoveSubject = Extract<MoveSubject, { kind: "thread" | "bot" }>;

export const liveSubject = (subject: MoveSubject): LiveMoveSubject | null =>
  subject.kind === "thread" || subject.kind === "bot" ? subject : null;

export const moveSubjectName = (subject: MoveSubject): string =>
  "agent" in subject ? subject.agent.name : subject.thread.title;

/** The copy Scuttle Connect keeps, which can continue elsewhere while its machine is offline. */
export const syncedRecord = (
  subject: MoveSubject,
  cloud: ReturnType<typeof useFleet>["cloud"],
): CloudAgent | CloudThread | undefined => {
  switch (subject.kind) {
    case "cloud-agent":
      return subject.agent;
    case "cloud-thread":
      return subject.thread;
    case "bot":
      return cloud?.cloudAgents.find((a) => a.id === subject.agent.id);
    case "thread":
      return cloud?.cloudThreads.find(
        (t) => t.id === (subject.thread.remoteThreadId ?? subject.thread.id),
      );
  }
};

export const sourceWorkspace = (
  subject: LiveMoveSubject,
  workspace: WorkspaceTarget,
  selfId: EnvironmentId | null,
): WorkspaceTarget => {
  if (subject.environmentId === undefined) return workspace;
  if (!subject.environmentId || subject.environmentId === selfId) return LOCAL;
  return { kind: "remote", environmentId: EnvironmentId.make(subject.environmentId) };
};

/** A machine's name inside a sentence. */
export const inSentence = (machineName: string): string =>
  machineName === LOCAL_ENVIRONMENT_LABEL ? "this machine" : machineName;
