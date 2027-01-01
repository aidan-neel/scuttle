import type { CaptainGoal, GoalMetricPoint, GoalStatus } from "@scuttle/contracts";
import {
  Check as CheckIcon,
  CheckCircle as CheckCircleIcon,
  Pause as PauseIcon,
  Play as PlayIcon,
  Undo as UndoIcon,
} from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Checkbox } from "@/components/ui/Checkbox.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { GoalChart } from "./GoalChart.tsx";
import { formatMetric, goalDelta, type GoalRun, goalRuns } from "./goalChartModel.ts";

export interface GoalsPaneProps {
  readonly goal: CaptainGoal;
  readonly points: ReadonlyArray<GoalMetricPoint>;
  readonly onStatusChange: (status: GoalStatus) => void;
  readonly onToggleCriterion: (id: string, done: boolean) => void;
}

const headline = (goal: CaptainGoal, runs: ReadonlyArray<GoalRun>): string | null => {
  if (goal.kind === "outcome") {
    if (goal.criteria.length === 0) return goal.title;
    return `${goal.criteria.filter(({ done }) => done).length} of ${goal.criteria.length}`;
  }
  const value = runs.findLast(({ kept }) => kept)?.value ?? goal.currentValue;
  return value === null ? null : formatMetric(value, goal.unit);
};

export function GoalsPane({ goal, points, onStatusChange, onToggleCriterion }: GoalsPaneProps) {
  const runs = goalRuns(points, goal.direction);
  const value = headline(goal, runs);
  const delta = goal.kind === "metric" ? goalDelta(runs) : null;

  return (
    <section
      aria-label={goal.title}
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-5 pt-1.5 pb-4"
    >
      <header className="flex shrink-0 items-end gap-2.5">
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="truncate font-mono text-label text-fg-secondary">{goal.key}</h3>
          {value !== null && (
            <p className="flex flex-wrap items-baseline gap-x-2.5">
              <span className="text-value font-semibold text-fg tabular-nums">{value}</span>
              {delta !== null && (
                <span
                  className={cn(
                    "text-label tabular-nums",
                    delta.direction === goal.direction ? "text-success" : "text-fg-muted",
                  )}
                >
                  {delta.text}
                </span>
              )}
            </p>
          )}
        </div>
        <GoalAction status={goal.status} onStatusChange={onStatusChange} />
      </header>

      {goal.kind === "outcome" && (
        <ul aria-label="Criteria" className="flex shrink-0 flex-col gap-0.5">
          {goal.criteria.map(({ id, label, done }) => (
            <li key={id}>
              <Checkbox checked={done} onCheckedChange={(next) => onToggleCriterion(id, next)}>
                {label}
              </Checkbox>
            </li>
          ))}
        </ul>
      )}

      {runs.length > 0 && (
        <>
          <GoalChart
            label={goal.metricName ?? goal.title}
            runs={runs}
            unit={goal.unit}
            target={goal.targetValue}
          />
          <RunsTable runs={runs} unit={goal.unit} />
        </>
      )}
      {runs.length === 0 && goal.kind === "metric" && (
        <p className="grid flex-1 place-items-center text-label text-fg-muted">No runs yet</p>
      )}
    </section>
  );
}

function GoalAction({
  status,
  onStatusChange,
}: {
  readonly status: GoalStatus;
  readonly onStatusChange: (status: GoalStatus) => void;
}) {
  if (status === "achieved" || status === "abandoned") {
    return (
      <span className="flex h-7 shrink-0 items-center gap-1.5 text-label text-fg-secondary">
        {status === "achieved" && (
          <Icon icon={CheckCircleIcon} className="size-3.75 text-success" />
        )}
        {status === "achieved" ? "Achieved" : "Abandoned"}
      </span>
    );
  }
  const paused = status === "paused";
  return (
    <Button
      onClick={() => onStatusChange(paused ? "active" : "paused")}
      className="px-2.5 font-medium"
    >
      <Icon icon={paused ? PlayIcon : PauseIcon} />
      {paused ? "Resume" : "Pause"}
    </Button>
  );
}

function RunsTable({
  runs,
  unit,
}: {
  readonly runs: ReadonlyArray<GoalRun>;
  readonly unit: string | null;
}) {
  return (
    <table className="w-full shrink-0 table-fixed text-label">
      <caption className="sr-only">Runs</caption>
      <colgroup>
        <col className="w-7.5" />
        <col />
        <col className="w-20" />
        <col className="w-24.5" />
      </colgroup>
      <thead className="sr-only">
        <tr>
          <th scope="col">Run</th>
          <th scope="col">Change</th>
          <th scope="col">Value</th>
          <th scope="col">Result</th>
        </tr>
      </thead>
      <tbody>
        {runs.toReversed().map((run) => (
          <tr key={run.id} className="h-7">
            <td className="pl-0.5 text-meta text-fg-faint tabular-nums">{run.number}</td>
            <td
              title={run.label ?? undefined}
              className={cn("truncate", run.kept ? "text-fg" : "text-fg-muted")}
            >
              {run.label ?? "No label"}
            </td>
            <td className="truncate text-right text-fg-secondary tabular-nums">
              {formatMetric(run.value, unit)}
            </td>
            <td className="pl-5">
              <span className="flex items-center gap-1.5 text-fg-secondary">
                <Icon
                  icon={run.kept ? CheckIcon : UndoIcon}
                  className={cn("size-3.5 shrink-0", run.kept ? "text-success" : "text-fg-muted")}
                />
                {run.kept ? "Kept" : "Reverted"}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
