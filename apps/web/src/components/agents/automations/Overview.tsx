import {
  CheckCircle,
  ChevronRight,
  ClockCircle,
  EditOne,
  GitPullRequest,
  Pause,
  Play,
  XCircle,
} from "@mynaui/icons-react";
import type { ScheduledTask, ScheduledTaskRun } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { Picker } from "@/components/ui/Picker.tsx";
import {
  cadenceText,
  dayText,
  hourText,
  localTime,
  metrics,
  preview,
  prNumber,
} from "./scheduleView.ts";

interface Props {
  task: ScheduledTask;
  tasks: readonly ScheduledTask[];
  runs: readonly ScheduledTaskRun[] | undefined;
  now: Date;
  busy: boolean;
  create: () => void;
  select: (id: string) => void;
  edit: () => void;
  start: () => void;
  toggle: () => void;
  detail: (id: string) => void;
}
export function RunStatus({ run }: { run: ScheduledTaskRun }) {
  return (
    <Icon
      className={
        "size-4 " +
        (run.status === "failed"
          ? "text-danger"
          : run.status === "completed"
            ? "text-success"
            : "text-input")
      }
      icon={
        run.status === "failed" ? XCircle : run.status === "completed" ? CheckCircle : ClockCircle
      }
      label={run.status}
    />
  );
}

function Timeline({ task, runs, now }: Pick<Props, "task" | "runs" | "now">) {
  const { timezone, enabled } = task;
  const config = task.automation!;
  const plan = preview(config, timezone, now);
  const next = plan.runs[0];
  if (!next)
    return (
      <p role="alert" className="text-danger">
        {plan.error}
      </p>
    );
  const min = Math.ceil((next.getTime() - now.getTime()) / 60000);
  const card = "rounded-card border border-edge bg-panel px-6";
  if (!enabled)
    return (
      <div className={card + " py-6"}>
        <h3 className="flex items-center gap-2 text-title font-medium">
          <Icon icon={Pause} className="size-4 text-warning" />
          Scheduled runs are paused
        </h3>
        <p className="mt-2 text-body text-fg-secondary">
          Resume to run again {dayText(next, timezone, now).toLowerCase()} at{" "}
          {localTime(next, timezone, true)}. Run now starts a single check and keeps the schedule
          paused.
        </p>
      </div>
    );
  const offset = Math.floor((config.start + config.end) / 2) - 12;
  const pct = (hour: number) => ((hour - offset) / 24) * 100 + "%";
  const pos = (date: Date) => {
    const [h, m] = localTime(date, timezone).split(":").map(Number);
    return ((h! + m! / 60 - offset + 24) % 24) + offset;
  };
  const today = (date: Date) => dayText(date, timezone, now) === "Today";
  const marks = [
    ...(runs ?? [])
      .filter((r) => today(new Date(r.startedAt)))
      .map((r) => ({
        date: new Date(r.startedAt),
        color: r.status === "failed" ? "bg-danger" : "bg-success",
      })),
    ...plan.runs
      .filter(today)
      .map((date, i) => ({ date, color: i === 0 ? "bg-input" : "border-2 border-input bg-panel" })),
  ];
  const nextTime = localTime(next, timezone, true);
  const overdue =
    task.nextRunAt &&
    Date.parse(task.nextRunAt) <= now.getTime() &&
    pos(now) >= config.start &&
    pos(now) < config.end;
  return (
    <div className={card + " py-5"}>
      <div className="flex flex-wrap items-center gap-2 text-label text-fg-muted">
        <Icon icon={ClockCircle} className="size-4" />
        <h3 className="text-title font-medium text-fg">
          {overdue
            ? "Next run due"
            : `Next run in ${min >= 60 ? Math.floor(min / 60) + "h " : ""}${min % 60}m`}
        </h3>
        {!overdue && (
          <span className="font-mono">
            {!today(next) && dayText(next, timezone, now) + " "}
            {nextTime}
          </span>
        )}
        <span className="ml-auto">
          Active daily{" "}
          <span className="font-mono text-fg-secondary">
            {hourText(config.start)} – {config.end === 24 ? "24:00" : hourText(config.end)}
          </span>
        </span>
      </div>
      <div className="relative my-8 h-0.5 bg-fg/20">
        <div
          className="absolute h-full bg-input"
          style={{ left: pct(config.start), width: ((config.end - config.start) / 24) * 100 + "%" }}
        />
        {Array.from({ length: 25 }, (_, i) => (
          <span
            key={i}
            style={{ left: (i / 24) * 100 + "%" }}
            className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-fg/40"
          />
        ))}
        {marks.map(({ date, color }, i) => (
          <span
            key={i}
            title={localTime(date, timezone)}
            style={{ left: pct(pos(date)) }}
            className={
              "absolute top-1/2 size-3 -translate-1/2 rounded-full ring-2 ring-panel " + color
            }
          />
        ))}
        <span
          className="absolute top-1/2 h-9 w-px -translate-y-1/2 bg-fg"
          style={{ left: pct(pos(now)) }}
        >
          <span className="absolute size-1.5 -translate-x-1/2 rounded-full bg-fg" />
        </span>
      </div>
      <div className="flex justify-between font-mono text-label text-fg-faint">
        {[0, 6, 12, 18, 24].map((i) => {
          const label = hourText((offset + i + 24) % 24);
          return (
            <span key={i} className={nextTime.startsWith(label) ? "text-input" : ""}>
              {label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function History({ task, runs, now, detail }: Pick<Props, "task" | "runs" | "now" | "detail">) {
  const [filter, set] = useState("all");
  const last = runs?.[0];
  const summary = last && metrics(last);
  return (
    <>
      {last && summary && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-body">
          <Icon icon={GitPullRequest} className="size-4 text-success" />
          {last.status === "running"
            ? "Run in progress"
            : last.status === "failed"
              ? "Last run had failures."
              : `Last run opened ${summary.prs.length === 1 ? "one PR" : summary.prs.length + " PRs"}.`}
          {summary.prs.map((pr) => (
            <button
              tabIndex={0}
              type="button"
              key={pr}
              className="text-input"
              onClick={() => openExternalUrl(pr)}
            >
              Review {prNumber(pr)} ↗
            </button>
          ))}
          <span className="ml-auto text-label text-fg-muted">
            {localTime(new Date(last.startedAt), task.timezone)} · {summary.triaged} issues triaged
          </span>
        </div>
      )}
      <div className="mt-12 mb-3 flex items-center justify-between">
        <h3 className="text-[1.0625rem] font-medium">Run history</h3>
        <Picker
          label="Filter runs"
          variant="ghost"
          value={filter}
          options={[
            { value: "all", label: "All runs" },
            { value: "completed", label: "Completed" },
            { value: "failed", label: "Failed" },
          ]}
          onValueChange={set}
        />
      </div>
      {!runs || !runs.length ? (
        <p className="text-label text-fg-muted">{runs ? "No runs yet." : "Loading runs…"}</p>
      ) : (
        <div className="overflow-auto">
          <table className="w-full text-right text-label whitespace-nowrap [&_td]:px-3 [&_th]:px-3 [&_th]:font-normal [&_tr]:border-b [&_tr]:border-dialog-line">
            <thead className="text-fg-muted">
              <tr className="h-10">
                {[
                  "Run",
                  "Started · " + localTime(now, task.timezone, true).slice(6),
                  "Duration",
                  "Scanned",
                  "Triaged",
                  "PRs opened",
                  "Failed",
                  "Cost",
                  "",
                ].map((label, i) => (
                  <th key={label} className={i < 3 ? "text-left" : ""}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.map((r, i) => {
                if (filter !== "all" && filter !== r.status) return null;
                const m = metrics(r),
                  date = new Date(r.startedAt);
                return (
                  <tr key={r.id} className="relative h-12 cursor-pointer font-mono hover:bg-fg/5">
                    <td>
                      <button
                        tabIndex={0}
                        className="flex items-center gap-2 text-fg-secondary after:absolute after:inset-0"
                        type="button"
                        onClick={() => detail(r.id)}
                      >
                        <RunStatus run={r} />#{task.runCount - i}
                      </button>
                    </td>
                    <td className="text-left">
                      <span className="font-sans">{dayText(date, task.timezone, now)}</span>{" "}
                      <span className="text-fg-secondary">{localTime(date, task.timezone)}</span>
                    </td>
                    <td className="text-left text-fg-muted">{m.duration}</td>
                    <td>{m.scanned}</td>
                    <td>{m.triaged}</td>
                    <td>{m.prs.length}</td>
                    <td className={m.failed ? "text-danger" : "text-fg-faint"}>{m.failed}</td>
                    <td>{m.cost}</td>
                    <td>
                      <Icon icon={ChevronRight} className="size-3.5 text-fg-faint" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
export function Overview(props: Props) {
  const { task, tasks, runs, now, busy, create, select, edit, start, toggle } = props;
  const config = task.automation!;
  return (
    <div className="mx-auto max-w-[57.5rem] pt-[2.625rem]">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Picker
          variant="field"
          label="Automation"
          value={task.id}
          options={tasks.map((t) => ({ value: t.id, label: t.name }))}
          onValueChange={select}
          className="mr-auto max-w-full pl-0 text-[1.375rem] font-medium tracking-tight [&_span]:leading-7"
          action={{ label: "New automation", icon: EditOne, onSelect: create }}
        />
        <Button variant="ghost" disabled={busy} onClick={edit}>
          <Icon icon={EditOne} />
          Edit
        </Button>
        <Button disabled={busy} onClick={toggle}>
          <Icon icon={task.enabled ? Pause : Play} />
          {task.enabled ? "Pause" : "Resume"}
        </Button>
        <Button variant="primary" disabled={busy || task.lastStatus === "running"} onClick={start}>
          <Icon icon={Play} />
          Run now
        </Button>
      </div>
      <div className="mb-7 flex items-center gap-2 text-label text-fg-muted">
        <span className={"size-2 rounded-full " + (task.enabled ? "bg-success" : "bg-warning")} />
        {task.enabled ? "Active" : "Paused"} · {cadenceText(config.cadence)} ·{" "}
        {[config.scuttle && "Scuttle", config.github && "GitHub"].filter(Boolean).join(" and ")}{" "}
        issues
      </div>
      <Timeline task={task} runs={runs} now={now} />
      <History {...props} />
    </div>
  );
}
