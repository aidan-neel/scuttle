import type { Database } from "bun:sqlite";
import { activeTriage, automationWorker } from "../services/schedule/triage.ts";

export function automationIssueOwner(db: Database, threadId: string, name: string, ref: unknown) {
  if (name !== "scuttle_issue_update" && name !== "scuttle_issue_list") return;
  return activeTriage(db, threadId)?.issues.find((i) => i.id === ref || i.key === ref)?.agentId;
}

export function checkAutomation(
  db: Database,
  threadId: string,
  name: string,
  args: Record<string, unknown>,
) {
  const mutation = name.startsWith("scuttle_issue_") && name !== "scuttle_issue_list";
  const delegate = name === "scuttle_delegate_task";
  const pr = name.startsWith("scuttle_pr_");
  const restricted =
    name === "scuttle_pr_merge" ||
    args.environmentId != null ||
    name.includes("scheduled_task") ||
    name === "scuttle_schedule_task" ||
    name === "scuttle_task_message";
  if (!mutation && !delegate && !pr && !restricted) return;
  const run = activeTriage(db, threadId);
  const worker = !run && automationWorker(db, threadId);
  if (!run && !worker) return;
  if (restricted || (worker && (delegate || mutation)))
    throw new Error(
      "Automations cannot merge, change schedules, resume workers or delegate remotely.",
    );
  if (!run) return;
  if ((delegate || pr) && run.config.action !== "fix")
    throw new Error("Only fix automations may delegate or work on PRs.");
  if (!mutation) return;
  const issue = run.issues.find((i) => i.id === args.issue || i.key === args.issue);
  if (name !== "scuttle_issue_update" || !issue || run.config.action === "triage")
    throw new Error("Issue changes are not allowed.");
  if (
    run.config.action === "comment" &&
    Object.keys(args).some((k) => !["issue", "labels", "comment"].includes(k))
  )
    throw new Error("This run can only label and comment.");
  if (args.state === "done" && issue.outcome?.kind !== "fixed")
    throw new Error("Report a verified fix first.");
}
