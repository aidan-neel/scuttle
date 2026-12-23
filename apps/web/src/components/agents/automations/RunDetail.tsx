import { ArrowLeft, CheckCircle, GitPullRequest, Github } from "@mynaui/icons-react";
import type { ScheduledTask, ScheduledTaskRun, TriageOutcome } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { ScuttleMark } from "@/components/ui/ScuttleLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { threadLocation } from "@/lib/workspaceScope.ts";
import { dayText, localTime, metrics, prNumber } from "./scheduleView.ts";
import { RunStatus } from "./Overview.tsx";

const labels = {
  fixed: "Fix ready",
  "needs-info": "Needs info",
  skipped: "Skipped",
  failed: "Failed",
  triaged: "Triaged",
};
function External({ url, label }: { url: string; label: string }) {
  return (
    <button
      tabIndex={0}
      type="button"
      className="text-input hover:underline"
      onClick={() => openExternalUrl(url)}
    >
      {label} ↗
    </button>
  );
}
function Verification({ fix }: { fix: Extract<TriageOutcome, { kind: "fixed" }> }) {
  return (
    <div className="mt-5 text-label">
      <div className="mb-3 flex justify-between font-medium">
        Verification
        <Link tabIndex={0} className="text-input" {...threadLocation(fix.worker)}>
          Worker thread ↗
        </Link>
      </div>
      {!!fix.evidence.length && (
        <div className="divide-y divide-dialog-line rounded-card border border-edge bg-panel px-4">
          {fix.evidence.map((e, i) => (
            <div className="flex flex-wrap items-center gap-2 py-2.5" key={i}>
              <Icon icon={CheckCircle} className="size-4 text-success" />
              <span className="w-24 capitalize">{e.check}</span>
              <span className="mr-auto text-fg-muted">{e.summary}</span>
              {e.url && (
                <External
                  url={e.url}
                  label={
                    e.check === "screenshot"
                      ? "View screenshot"
                      : e.check === "tests"
                        ? "Test output"
                        : "Typecheck log"
                  }
                />
              )}
            </div>
          ))}
        </div>
      )}
      <div className="mt-5 flex items-center gap-2">
        <span className="size-2 rounded-full bg-warning" />
        Awaiting your approval
        <Button className="ml-auto" variant="primary" onClick={() => openExternalUrl(fix.pr)}>
          <Icon icon={GitPullRequest} />
          Review PR {prNumber(fix.pr)}
        </Button>
      </div>
    </div>
  );
}
export function RunDetail({
  task,
  run,
  number,
  now,
  back,
  conversation,
}: {
  task: ScheduledTask;
  run: ScheduledTaskRun;
  number: number;
  now: Date;
  back: () => void;
  conversation: () => void;
}) {
  const m = metrics(run),
    date = new Date(run.startedAt);
  return (
    <div className="mx-auto max-w-[53.125rem] pt-8">
      <div className="flex justify-between text-label">
        <Button variant="ghost" className="pl-0" onClick={back}>
          <Icon icon={ArrowLeft} />
          {task.name}
        </Button>
        <button tabIndex={0} type="button" className="text-input" onClick={conversation}>
          Open thread ↗
        </button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-label">
        <h2 className="text-[1.375rem] leading-7 font-medium tracking-tight">Run #{number}</h2>
        <RunStatus run={run} />
        <span
          className={"capitalize " + (run.status === "failed" ? "text-danger" : "text-success")}
        >
          {run.status}
        </span>
        <span className="ml-auto tabular-nums text-fg-muted">
          {dayText(date, task.timezone, now)}, {localTime(date, task.timezone, true)} · {m.duration}{" "}
          · {m.cost}
        </span>
      </div>
      <p className="mt-3 mb-6 text-label text-fg-muted">
        {m.scanned} scanned　·　{m.triaged} triaged　·　{m.prs.length} PR
        {m.prs.length === 1 ? "" : "s"} opened　·　{m.failed} failed
      </p>
      {run.error && <p className="my-4 text-body text-danger">{run.error}</p>}
      {run.triage?.issues.length === 0 && (
        <p className="text-body text-fg-muted">No matching issues.</p>
      )}
      {run.triage?.issues.map(({ id, key, title, github, outcome: o }) => (
        <article className="relative border-t border-dialog-line py-5 pl-7" key={id}>
          <div className="flex flex-wrap items-center gap-2 text-label">
            {github ? (
              <>
                <Icon icon={Github} className="absolute left-0 size-4" />
                <External url={github.url} label={"GitHub #" + github.number} />
              </>
            ) : (
              <Link
                tabIndex={0}
                className="tabular-nums text-input"
                to="/issues"
                search={{ issue: id }}
              >
                <ScuttleMark className="absolute left-0 size-5" />
                {key}
              </Link>
            )}
            <h3 className="mr-auto text-title font-medium">{title}</h3>
            <span
              className={
                o?.kind === "fixed"
                  ? "text-success"
                  : o?.kind === "failed"
                    ? "text-danger"
                    : o?.kind === "needs-info"
                      ? "text-warning"
                      : "text-fg-muted"
              }
            >
              {o?.kind === "fixed" && <Icon icon={GitPullRequest} className="mr-1 inline size-4" />}
              {o ? labels[o.kind] : "Pending"}
            </span>
          </div>
          {o && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-label text-fg-muted">
              {o.reason}
              {o.kind === "fixed" && (
                <>
                  <External url={o.pr} label={"PR " + prNumber(o.pr)} />
                  <span
                    className={
                      o.ci === "passed" ? "text-success" : o.ci === "failed" ? "text-danger" : ""
                    }
                  >
                    CI {o.ci}
                  </span>
                </>
              )}
              {o.kind === "needs-info" && o.comment && (
                <External url={o.comment} label="View comment" />
              )}
            </div>
          )}
          {o?.kind === "fixed" && <Verification fix={o} />}
        </article>
      ))}
    </div>
  );
}
