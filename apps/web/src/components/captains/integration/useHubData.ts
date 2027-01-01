import type { CaptainGoal, GoalStatus, PrSnapshot, Thread } from "@scuttle/contracts";
import { useThreadPrWatches } from "@/components/git/PrWatchSection.tsx";
import type { GitStatusState } from "@/components/git/useGitStatus.ts";
import { workerLook } from "@/components/agents/workerLook.ts";
import { type QuotaAccount, quotaAccounts } from "@/components/quota/quotaGauge.ts";
import { formatResetTime } from "@/components/settings/limits/limitsModel.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useUsageLimits } from "@/lib/usageLimits.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { slotName } from "../swarms/CrewMark.tsx";
import { formatMetric } from "../swarms/goalChartModel.ts";
import {
  type GoalDetail,
  useCaptainGoals,
  useDriveEntries,
  useGoalDetails,
  useSubagentRuns,
} from "../workApi.ts";
import type { HubData, HubGoal, HubLimit, HubPullRequest, PaneLoad } from "../workspace/index.ts";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";
import { isPage, pageTitle } from "./drivePages.ts";
import { useCrewSlots } from "./crewWorktrees.ts";

const GOAL_STATUS: Record<GoalStatus, string> = {
  active: "Active",
  achieved: "Achieved",
  paused: "Paused",
  abandoned: "Abandoned",
};

const hubGoal = (goal: CaptainGoal, detail: GoalDetail | undefined): HubGoal => {
  const base = { id: goal.id, name: goal.key };
  if (goal.kind === "metric" && goal.targetValue !== null) {
    const points = (detail?.points ?? []).map(({ value }) => value);
    const current = points.at(-1) ?? goal.currentValue;
    return {
      ...base,
      value: current === null ? "No data" : formatMetric(current, goal.unit),
      target: formatMetric(goal.targetValue, goal.unit),
      targetValue: goal.targetValue,
      points,
    };
  }
  const done = goal.criteria.filter((criterion) => criterion.done).length;
  return {
    ...base,
    value: goal.criteria.length === 0 ? GOAL_STATUS[goal.status] : String(done),
    target: goal.criteria.length === 0 ? GOAL_STATUS.achieved : String(goal.criteria.length),
    targetValue: goal.criteria.length,
    points: [],
  };
};

const hubPullRequest = (snapshot: PrSnapshot): HubPullRequest => ({
  number: snapshot.number,
  title: snapshot.title,
  state: snapshot.state === "open" && snapshot.isDraft ? "draft" : snapshot.state,
  changes: null,
});

/** One bar per provider, from the account closest to its cap. */
const hubLimits = (accounts: ReadonlyArray<QuotaAccount>): ReadonlyArray<HubLimit> =>
  [
    ...new Map(
      accounts
        .toReversed()
        .map(({ snapshot, tightest }) => [
          snapshot.providerKind,
          { provider: snapshot.providerKind, usedPercent: Math.round(tightest.usedPercent) },
        ]),
    ).values(),
  ].toReversed();

/** Everything the New tab page lists. Only goals and subagents can hold it back. */
export function useHubData(thread: Thread, git: GitStatusState): PaneLoad<HubData> {
  const now = useMinuteNow();
  const workbench = useCaptainWorkbench();
  const goals = useCaptainGoals(thread.id);
  const goalDetails = useGoalDetails(
    goals.kind === "ready"
      ? goals.value.filter(({ kind }) => kind === "metric").map(({ id }) => id)
      : [],
  );
  const runs = useSubagentRuns(thread.id);
  const usage = useUsageLimits();
  const { watches } = useThreadPrWatches(thread.id);
  const drive = useDriveEntries(
    thread.captain === undefined ? null : { scope: "captain", id: thread.id },
  );
  const slots = useCrewSlots(thread);
  const threads = useWorkspaceSelector((state) => state.threads);
  const agents = useWorkspaceSelector((state) => state.agents);

  const failed = [goals, runs].flatMap((load) => (load.kind === "failed" ? [load.onRetry] : []));
  if (failed.length > 0) {
    return { kind: "failed", onRetry: () => failed.forEach((retry) => retry()) };
  }
  if (goals.kind !== "ready" || runs.kind !== "ready") return { kind: "loading" };

  const accounts = usage.kind === "ready" ? quotaAccounts(usage.report.providers, now) : [];
  const lead = agents.find(({ primaryThreadId }) => primaryThreadId === thread.id);
  const { status } = git;

  return {
    kind: "ready",
    value: {
      requests: (workbench?.pendingAsks ?? []).map(({ id, title, createdAt }) => ({
        id,
        title,
        createdAt,
      })),
      goals: goals.value
        .toSorted((a, b) => Number(b.status === "active") - Number(a.status === "active"))
        .map((goal) => hubGoal(goal, goalDetails.get(goal.id))),
      limits: hubLimits(accounts),
      limitsResetAt: formatResetTime(accounts[0]?.tightest.resetsAt, now),
      subagents: runs.value.flatMap((run) => {
        const child = threads.find(({ id }) => id === run.childThreadId);
        return [
          {
            id: run.id,
            name: run.title,
            look: workerLook(
              { childThreadId: run.childThreadId },
              agents.find(({ primaryThreadId }) => primaryThreadId === run.childThreadId),
              lead,
            ),
            provider: (child ?? thread).modelSelection.providerKind,
            working: run.status === "running",
          },
        ];
      }),
      pullRequests: watches.flatMap(({ lastSnapshot }) =>
        lastSnapshot === undefined ? [] : [hubPullRequest(lastSnapshot)],
      ),
      pages:
        drive.kind === "ready"
          ? drive.value.filter(isPage).map(({ path, updatedAt }) => ({
              id: path,
              title: pageTitle(path),
              updatedAt,
            }))
          : [],
      diffs:
        status?.kind === "repo" && status.files.length > 0
          ? [{ branch: status.branch ?? "Detached", fileCount: status.files.length }]
          : [],
      services: slots.flatMap(({ slot, port, branch }) =>
        port === undefined
          ? []
          : [{ id: String(slot), name: branch, slot: slotName(slot), port, status: null }],
      ),
    },
  };
}
