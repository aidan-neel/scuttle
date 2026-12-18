import { Menu } from "@base-ui/react/menu";
import { ChevronDown, ClockCircle, Code, Lock, X } from "@mynaui/icons-react";
import { createScuttleApiClient } from "@scuttle/client-runtime";
import {
  AgentIssueState,
  type Agent,
  type Automation,
  type ScheduledTask,
  type ProjectGithubSync,
} from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { useEffect, useState, type ReactNode } from "react";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { usePlatformEvents } from "@/lib/platformEvents.ts";
import { cadenceText, dayText, hourText, localTime, preview } from "./scheduleView.ts";

const field =
  "flex h-8 min-w-0 items-center gap-2 rounded-control border border-edge bg-panel px-2.5 text-label text-fg focus-visible:shadow-focus";
const row =
  "grid grid-cols-[minmax(6rem,25%)_minmax(0,1fr)] items-center gap-2 text-label text-fg-muted";
const block = "flex flex-col gap-2 border-t border-dialog-line py-3.5";
const title = "mb-1 text-body font-medium";
const checks = ["tests", "typecheck", "screenshot"] as const;
const actions = [
  ["triage", "Triage only"],
  ["comment", "Label and comment"],
  ["fix", "Fix with a worker and open a PR"],
] as const;
const intervals = [3, 6, 12, 24] as const;
const toggle = <T,>(list: readonly T[], item: T) =>
  list.includes(item) ? list.filter((v) => v !== item) : [...list, item];
const labelList = (s: string) =>
  s
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);
const display = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");
function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={row}>
      <span>{label}</span>
      {children}
    </div>
  );
}

function useSync(projectId: string) {
  const target = useWorkspaceTarget();
  const [sync, set] = useState<ProjectGithubSync>();
  useEffect(() => {
    let current = true;
    void targetBaseUrl(target)
      .then((url) => createScuttleApiClient(url).getGithubIssueSync(projectId))
      .then((value) => {
        if (current) set(value);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [projectId, target]);
  usePlatformEvents((e) => {
    if (e.kind === "github.sync.updated" && e.sync.projectId === projectId) set(e.sync);
  });
  return sync;
}

export function Setup({
  agent,
  task,
  now,
  busy,
  error,
  cancel,
  save,
}: {
  agent: Agent;
  task: ScheduledTask | null;
  now: Date;
  busy: boolean;
  error: string;
  cancel: () => void;
  save: (fields: { name: string; automation: Automation; timezone: string }) => void;
}) {
  const providers = useWorkspaceSelector((s) => s.providers);
  const sync = useSync(agent.projectId);
  const remote = sync?.enabled && sync.status.kind === "synced" ? sync.status.repo : null;
  const [name, setName] = useState(task?.name ?? "Issue triage");
  const [timezone, zone] = useState(
    task?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const [config, set] = useState<Automation>(
    () =>
      task?.automation ?? {
        agentId: agent.id,
        cadence: { kind: "interval", hours: 6 },
        start: 8,
        end: 21,
        scuttle: { states: ["backlog", "todo"], labels: [] },
        github: null,
        action: "fix",
        workerModel: agent.modelSelection,
        maxWorkers: 2,
        verification: checks,
      },
  );
  const patch = (next: Partial<Automation>) => set({ ...config, ...next });
  const { cadence, scuttle, github, verification } = config;
  const [localLabels, local] = useState(scuttle?.labels.join(", ") ?? "");
  const [remoteLabels, git] = useState(github?.labels.join(", ") ?? "");
  const plan = preview(config, timezone, now);
  const enabled =
    !!name.trim() &&
    !plan.error &&
    !!(scuttle || github) &&
    scuttle?.states.length !== 0 &&
    (!github ||
      (!!remote &&
        github.owner === remote.owner &&
        github.repo === remote.repo &&
        github.host === remote.host));
  const submit = () =>
    save({
      name: name.trim(),
      timezone,
      automation: {
        ...config,
        scuttle: scuttle && { ...scuttle, labels: labelList(localLabels) },
        github: github && { ...github, labels: labelList(remoteLabels) },
      },
    });
  const previewList = (
    <div className="mt-8 text-body">
      <div className="flex justify-between pb-3 font-medium">
        Upcoming runs
        <span className="text-label font-normal text-fg-muted">
          {timezone.split("/").at(-1)?.replaceAll("_", " ")} time
        </span>
      </div>
      {plan.runs.map((date) => (
        <div
          key={date.toISOString()}
          className="flex h-11 items-center gap-2 border-t border-dialog-line text-fg-secondary"
        >
          <Icon icon={ClockCircle} className="size-4" />
          {dayText(date, timezone, now)}
          <span className="ml-auto font-mono text-fg">{localTime(date, timezone)}</span>
        </div>
      ))}
      <div className="mt-4 flex items-center gap-2 font-mono text-meta text-fg-muted">
        <Icon icon={Code} className="size-4" />
        {plan.cron}
      </div>
    </div>
  );
  return (
    <div className="@container flex min-h-0 flex-1">
      <div className="hidden flex-1 items-center justify-center p-6 @min-[60rem]:flex">
        <div className="w-full max-w-[22.5rem]">
          <BotIdenticon avatar={botAvatarFor(agent)} size="xl" className="size-12" />
          <h2 className="mt-3 text-[1.375rem] font-medium tracking-tight wrap-anywhere">{name}</h2>
          <p className="mt-2 text-body text-fg-secondary">
            {agent.name} will check for issues{" "}
            {cadence.kind === "interval"
              ? cadenceText(cadence).toLowerCase()
              : "on your custom schedule"}
            .
          </p>
          {previewList}
        </div>
      </div>
      <section
        aria-label="Automation settings"
        className="ml-auto flex w-full min-w-0 flex-col border-l border-edge bg-panel shadow-xl @min-[60rem]:w-[38.375rem]"
      >
        <header className="flex min-h-13 items-center justify-between border-b border-dialog-line px-6 font-medium">
          {task ? "Edit" : "New"} automation
          <Button variant="ghost" size="icon" aria-label="Close" onClick={cancel}>
            <Icon icon={X} />
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6">
          <div className="flex flex-col gap-2 py-4">
            <label className={row}>
              Name
              <input
                className={field}
                value={name}
                maxLength={160}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <Row label="Agent">
              <span className={field}>
                <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
                {agent.name}
              </span>
            </Row>
          </div>
          <div className={block}>
            <h3 className={title}>Schedule</h3>
            <Row label="Repeat every">
              <div className="flex flex-wrap rounded-control border border-edge p-0.5">
                {intervals.map((hours) => (
                  <Button
                    key={hours}
                    size="sm"
                    variant="quiet"
                    aria-pressed={cadence.kind === "interval" && cadence.hours === hours}
                    className="flex-1 aria-pressed:bg-fg/10"
                    onClick={() => patch({ cadence: { kind: "interval", hours } })}
                  >
                    {hours}h
                  </Button>
                ))}
                <Button
                  size="sm"
                  variant="quiet"
                  aria-pressed={cadence.kind === "cron"}
                  className="flex-1 aria-pressed:bg-fg/10"
                  onClick={() => patch({ cadence: { kind: "cron", expression: plan.cron } })}
                >
                  Custom cron
                </Button>
              </div>
            </Row>
            {cadence.kind === "cron" && (
              <label className={row}>
                Cron expression
                <input
                  className={field + " font-mono"}
                  value={cadence.expression}
                  onChange={(e) => patch({ cadence: { kind: "cron", expression: e.target.value } })}
                />
              </label>
            )}
            <Row label="Active hours">
              <div className="flex flex-wrap items-center gap-2">
                {(["start", "end"] as const).map((k) => (
                  <label className="flex items-center gap-2" key={k}>
                    {k === "end" && "to"}
                    <select
                      className={field + " font-mono"}
                      aria-label={k === "start" ? "Start hour" : "End hour"}
                      value={config[k]}
                      onChange={(e) => patch({ [k]: Number(e.target.value) })}
                    >
                      {Array.from({ length: 24 }, (_, i) => i + (k === "end" ? 1 : 0)).map((h) => (
                        <option value={h} key={h}>
                          {h === 24 ? "24:00" : hourText(h)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <select
                  className={field + " flex-1"}
                  aria-label="Time zone"
                  value={timezone}
                  onChange={(e) => zone(e.target.value)}
                >
                  {[...new Set([timezone, "UTC", ...Intl.supportedValuesOf("timeZone")])].map(
                    (t) => (
                      <option key={t} value={t}>
                        {t.replaceAll("_", " ")}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </Row>
            {plan.error && (
              <p role="alert" className="text-label text-danger">
                {plan.error}
              </p>
            )}
            <div className="@min-[60rem]:hidden">{previewList}</div>
          </div>
          <div className={block}>
            <h3 className={title}>Issue sources</h3>
            <Row
              label={
                <label className="flex gap-2 text-fg">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={!!scuttle}
                    onChange={() =>
                      patch({
                        scuttle: scuttle ? null : { states: ["backlog", "todo"], labels: [] },
                      })
                    }
                  />
                  Scuttle
                </label>
              }
            >
              <div className="flex gap-2">
                <Menu.Root>
                  <Menu.Trigger className={field + " flex-1 justify-between"} disabled={!scuttle}>
                    <span className="truncate">
                      {scuttle?.states.map(display).join(", ") || "Select states"}
                    </span>
                    <Icon icon={ChevronDown} className="size-4" />
                  </Menu.Trigger>
                  <MenuPopup label="Issue states">
                    {AgentIssueState.literals.map((state) => (
                      <Menu.CheckboxItem
                        className={MENU_ITEM_CLASS}
                        closeOnClick={false}
                        checked={scuttle?.states.includes(state) ?? false}
                        onCheckedChange={() =>
                          scuttle &&
                          patch({ scuttle: { ...scuttle, states: toggle(scuttle.states, state) } })
                        }
                        key={state}
                      >
                        {display(state)}
                        <Menu.CheckboxItemIndicator>✓</Menu.CheckboxItemIndicator>
                      </Menu.CheckboxItem>
                    ))}
                  </MenuPopup>
                </Menu.Root>
                <input
                  className={field + " w-1/3"}
                  aria-label="Scuttle labels, comma separated"
                  disabled={!scuttle}
                  placeholder="Any label"
                  value={localLabels}
                  onChange={(e) => local(e.target.value)}
                />
              </div>
            </Row>
            <Row
              label={
                <label className="flex gap-2 text-fg">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    disabled={!remote && !github}
                    checked={!!github}
                    onChange={() =>
                      patch({ github: github || !remote ? null : { ...remote, labels: [] } })
                    }
                  />
                  GitHub
                </label>
              }
            >
              <div className="flex items-center gap-2">
                {remote ? (
                  <span className={field + " flex-1 truncate"}>
                    {remote.owner}/{remote.repo}
                  </span>
                ) : (
                  <span className="flex-1 text-meta">
                    Connect GitHub and sync this project to include issues.
                  </span>
                )}
                <input
                  className={field + " w-1/3"}
                  aria-label="GitHub labels, comma separated"
                  disabled={!github}
                  placeholder="Any label"
                  value={remoteLabels}
                  onChange={(e) => git(e.target.value)}
                />
              </div>
            </Row>
          </div>
          <div className={block}>
            <h3 className={title}>Allowed actions</h3>
            {actions.map(([action, label]) => (
              <label key={action} className="flex items-center gap-2 text-body">
                <input
                  type="radio"
                  name="action"
                  className="size-4 accent-primary"
                  checked={config.action === action}
                  onChange={() => patch({ action })}
                />
                {label}
              </label>
            ))}
            {config.action === "fix" && (
              <>
                <Row label="Model">
                  <div className={field}>
                    <ModelPicker
                      providers={providers}
                      variant="field"
                      selection={config.workerModel}
                      onChange={(workerModel) => patch({ workerModel })}
                    />
                  </div>
                </Row>
                <Row label="Parallel workers">
                  <label className="flex items-center gap-2">
                    <select
                      aria-label="Parallel workers"
                      className={field}
                      value={config.maxWorkers}
                      onChange={(e) => patch({ maxWorkers: Number(e.target.value) })}
                    >
                      {Array.from({ length: 16 }, (_, i) => (
                        <option key={i}>{i + 1}</option>
                      ))}
                    </select>
                    maximum per run
                  </label>
                </Row>
              </>
            )}
          </div>
          {config.action === "fix" && (
            <div className={block}>
              <h3 className={title}>Required before marking an issue resolved</h3>
              <div className="flex flex-wrap gap-5">
                {checks.map((c) => (
                  <label className="flex gap-2 text-label" key={c}>
                    <input
                      type="checkbox"
                      checked={verification.includes(c)}
                      onChange={() => patch({ verification: toggle(verification, c) })}
                      className="size-4 accent-primary"
                    />
                    {display(c)}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        {error && (
          <p role="alert" className="px-6 text-label text-danger">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap items-center gap-2 border-t border-dialog-line px-6 py-4">
          <span className="mr-auto flex items-center gap-2 text-meta text-fg-muted">
            <Icon icon={Lock} className="size-4" />
            Never merges. PRs wait for your approval.
          </span>
          <Button variant="quiet" disabled={busy} onClick={cancel}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!enabled || busy} onClick={submit}>
            {task ? "Save changes" : "Create automation"}
          </Button>
        </footer>
      </section>
    </div>
  );
}
