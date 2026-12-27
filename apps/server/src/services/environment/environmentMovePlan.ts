import {
  type EnvironmentBinding,
  environmentLabel,
  type Project,
  type RemoteWorkerSnapshot,
  type Thread,
  type ThreadRuntime,
} from "@scuttle/contracts";
import { formatDelegationLink } from "../agent/agentWorkStore.ts";
import { inertTags } from "../agent/agentText.ts";
import { singleLine } from "../compactionSections.ts";

export type EnvironmentMovePlan =
  | {
      readonly kind: "move";
      readonly from: EnvironmentBinding | null;
      readonly to: EnvironmentBinding | null;
      readonly fromCwd: string;
      readonly toCwd: string;
      readonly runtime: ThreadRuntime;
    }
  | {
      readonly kind: "rejected";
      readonly reason: "conflict" | "invalid";
      readonly detail: string;
    };

const sameEnvironment = (a: EnvironmentBinding | null, b: EnvironmentBinding | null): boolean =>
  (a?.id ?? null) === (b?.id ?? null);

const localCwdCandidate = (
  thread: Thread,
  project: Project,
  isLocalDirectory: (path: string) => boolean,
): string | null => {
  if (
    thread.remoteThreadId !== undefined &&
    thread.worktreePath &&
    isLocalDirectory(thread.worktreePath)
  )
    return thread.worktreePath;
  if (thread.remoteThreadId === undefined && isLocalDirectory(thread.cwd)) return thread.cwd;
  if (project.environment === undefined && isLocalDirectory(project.path)) return project.path;

  return null;
};

export type PlannedMove = Extract<EnvironmentMovePlan, { kind: "move" }>;

/** Decides where a thread lands on another machine, or why it can't move there. */
export const planEnvironmentMove = (input: {
  readonly thread: Thread;
  readonly project: Project;
  readonly target: EnvironmentBinding | null;
  readonly requestedCwd: string | undefined;
  readonly isRunning: boolean;
  readonly finishMove?: boolean | undefined;
  readonly isLocalDirectory: (path: string) => boolean;
  readonly expandLocalPath: (path: string) => string;
}): EnvironmentMovePlan => {
  const { thread, project, target, requestedCwd } = input;
  const from = thread.environment ?? null;
  if (input.isRunning) {
    return {
      kind: "rejected",
      reason: "conflict",
      detail: "It's working on a turn. Queue the move, and it happens when the turn ends.",
    };
  }
  const finishing = input.finishMove && target !== null && thread.remoteThreadId === undefined;
  if (sameEnvironment(from, target) && !finishing) {
    return {
      kind: "rejected",
      reason: "conflict",
      detail: `This thread already runs on ${environmentLabel(target)}.`,
    };
  }

  if (target !== null) {
    const toCwd = requestedCwd ?? thread.cwd;
    return { kind: "move", from, to: target, fromCwd: thread.cwd, toCwd, runtime: "local" };
  }

  const toCwd =
    requestedCwd === undefined
      ? localCwdCandidate(thread, project, input.isLocalDirectory)
      : input.expandLocalPath(requestedCwd);
  if (toCwd === null || !input.isLocalDirectory(toCwd)) {
    return {
      kind: "rejected",
      reason: "invalid",
      detail: `Choose a folder on This machine: ${toCwd ?? thread.cwd} doesn't exist here.`,
    };
  }

  const keepsWorktree = thread.worktreePath !== undefined && toCwd === thread.worktreePath;
  return {
    kind: "move",
    from,
    to: null,
    fromCwd: thread.cwd,
    toCwd,
    runtime: keepsWorktree ? "worktree" : "local",
  };
};

export const environmentHandoffFocus = (plan: PlannedMove) =>
  `Moving this conversation from ${environmentLabel(plan.from)} to ${environmentLabel(plan.to)}. Keep what the next session on ${environmentLabel(plan.to)} needs to continue the work.`;

const MAX_TITLE_CHARS = 120;
const MAX_DOING_CHARS = 160;
const MAX_QUESTION_CHARS = 300;

const describeWorker = (
  { delegation, thread, questions, approvals, doing }: RemoteWorkerSnapshot,
  from: string,
): string => {
  const machine = delegation.remote?.environment.name ?? from;
  const question = questions.find((entry) => entry.status === "pending");
  const facts = [
    `delegation ${delegation.id}`,
    `branch ${thread.branch}`,
    ...(delegation.prUrl ? [`PR ${delegation.prUrl}`] : []),
  ];
  const lines = [
    `- [${delegation.status}] ${formatDelegationLink(delegation)} ${singleLine(delegation.title, MAX_TITLE_CHARS)}, on ${machine} (${facts.join(", ")})`,
    ...(doing ? [`  Doing: ${singleLine(doing, MAX_DOING_CHARS)}`] : []),
    ...(question ? [`  Asks you: ${singleLine(question.question, MAX_QUESTION_CHARS)}`] : []),
    ...approvals.map(
      (approval) =>
        `  Waits for approval ${approval.id}: ${singleLine(approval.title, MAX_TITLE_CHARS)}`,
    ),
  ];

  return inertTags(lines.join("\n"));
};

const crewSection = (workers: ReadonlyArray<RemoteWorkerSnapshot>, from: string): string =>
  workers.length === 0
    ? ""
    : [
        "## Your workers",
        "They keep running where they are and report to you here. Scuttle wakes you with their results, questions and approvals. Reach them with the scuttle_task tools as before. Don't start another worker for the same work.",
        ...workers.map((worker) => describeWorker(worker, from)),
      ].join("\n");

/** The note that opens the next session, ahead of the conversation summary. */
export const formatEnvironmentHandoffNote = (
  plan: Pick<PlannedMove, "from" | "to" | "fromCwd" | "toCwd">,
  work: {
    readonly summary: string;
    readonly workers: ReadonlyArray<RemoteWorkerSnapshot>;
    readonly queuedCount: number;
  },
): string => {
  const from = environmentLabel(plan.from);
  const to = environmentLabel(plan.to);
  const queued =
    work.queuedCount === 0
      ? []
      : [
          `Still queued from the user: ${work.queuedCount} ${work.queuedCount === 1 ? "message" : "messages"}, next in this conversation.`,
        ];
  const note = [
    "# Environment handoff",
    `From: ${from}, ${plan.fromCwd}`,
    `To: ${to}, ${plan.toCwd}`,
    `This session continues on ${to}. Files, processes, and uncommitted changes from ${from} are only here if they were pushed or copied, so check the workspace before relying on them.`,
    ...queued,
  ].join("\n");

  return [note, crewSection(work.workers, from), work.summary.trim()]
    .filter((section) => section.length > 0)
    .join("\n\n");
};
