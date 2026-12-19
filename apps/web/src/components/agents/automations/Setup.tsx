import { Menu } from "@base-ui/react/menu";
import { Lock } from "@mynaui/icons-react";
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
import { Checkbox } from "@/components/ui/Checkbox.tsx";
import { DialogShell, DialogTitle, DialogCloseButton } from "@/components/ui/DialogShell.tsx";
import { Picker, PillChevron, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { RadioGroup } from "@/components/ui/RadioGroup.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { usePlatformEvents } from "@/lib/platformEvents.ts";
import { dayText, hourText, localTime, preview } from "./scheduleView.ts";

const field =
  "flex h-8 min-w-0 items-center gap-2 rounded-control border border-edge bg-panel px-3 text-label text-fg outline-none focus-visible:shadow-focus disabled:opacity-40";
const trigger = field + " justify-between";
const row =
  "grid min-h-8 items-center gap-1 @sm:grid-cols-[9rem_minmax(0,1fr)] @sm:gap-3 text-label text-fg-muted";
const block = "flex flex-col gap-2 border-t border-dialog-line py-3";
const title = "mb-1 text-body font-medium";
const checks = ["tests", "typecheck", "screenshot"] as const;
const actions = [
  { value: "triage", label: "Triage only" },
  { value: "comment", label: "Label and comment" },
  { value: "fix", label: "Fix with a worker and open a PR" },
] as const;
const hours = Array.from({ length: 25 }, (_, i) => ({
  value: String(i),
  label: i === 24 ? "24:00" : hourText(i),
}));
const workers = Array.from({ length: 16 }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}));
const zones = ["UTC", ...Intl.supportedValuesOf("timeZone")];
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
  const next = plan.runs[0];
  return (
    <DialogShell
      open
      onOpenChange={(open) => {
        if (!open && !busy) cancel();
      }}
      className="inset-y-4 my-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100vw-2rem))] border border-edge"
    >
      <header className="flex h-12 shrink-0 items-center border-b border-dialog-line px-5">
        <DialogTitle>{task ? "Edit" : "New"} automation</DialogTitle>
        <DialogCloseButton />
      </header>
      <div className="@container min-h-0 overflow-y-auto overscroll-contain px-5">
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
              <span className="truncate">{agent.name}</span>
            </span>
          </Row>
        </div>
        <div className={block}>
          <h3 className={title}>Schedule</h3>
          <Row label="Repeat every">
            <div className="flex min-h-8 flex-wrap items-center rounded-control border border-edge p-0.5">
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
              <Picker
                label="Start hour"
                variant="field"
                className={trigger + " w-24 font-mono tabular-nums"}
                popupClassName="font-mono tabular-nums"
                value={String(config.start)}
                options={hours.slice(0, 24)}
                onValueChange={(value) => patch({ start: Number(value) })}
              />
              to
              <Picker
                label="End hour"
                variant="field"
                className={trigger + " w-24 font-mono tabular-nums"}
                popupClassName="font-mono tabular-nums"
                value={String(config.end)}
                options={hours.slice(1)}
                onValueChange={(value) => patch({ end: Number(value) })}
              />
              <Picker
                label="Time zone"
                variant="field"
                className={trigger + " flex-1 basis-48 font-sans"}
                value={timezone}
                options={(zones.includes(timezone) ? zones : [timezone, ...zones]).map((value) => ({
                  value,
                  label: value.replaceAll("_", " "),
                }))}
                onValueChange={zone}
              />
            </div>
          </Row>
          {plan.error && (
            <p role="alert" className="text-label text-danger">
              {plan.error}
            </p>
          )}
          {next && (
            <div className="flex flex-wrap items-center gap-x-3 text-meta text-fg-muted @sm:pl-[9.75rem]">
              <span>
                Next run {dayText(next, timezone, now).toLowerCase()} at{" "}
                <span className="font-mono tabular-nums">{localTime(next, timezone)}</span>
              </span>
              {cadence.kind === "interval" && (
                <span className="ml-auto font-mono">{plan.cron}</span>
              )}
            </div>
          )}
        </div>
        <div className={block}>
          <h3 className={title}>Issue sources</h3>
          <Row
            label={
              <Checkbox
                checked={!!scuttle}
                onCheckedChange={() =>
                  patch({
                    scuttle: scuttle ? null : { states: ["backlog", "todo"], labels: [] },
                  })
                }
              >
                Scuttle
              </Checkbox>
            }
          >
            <div className="flex gap-2">
              <Menu.Root>
                <Menu.Trigger
                  className={pillTriggerClass(trigger + " flex-1", "field")}
                  disabled={!scuttle}
                >
                  <span className="truncate">
                    {scuttle?.states.map(display).join(", ") || "Select states"}
                  </span>
                  <PillChevron />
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
              <Checkbox
                disabled={!remote && !github}
                checked={!!github}
                onCheckedChange={() =>
                  patch({ github: github || !remote ? null : { ...remote, labels: [] } })
                }
              >
                GitHub
              </Checkbox>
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
          <Row label="Allowed actions">
            <RadioGroup
              label="Allowed actions"
              value={config.action}
              options={actions}
              onValueChange={(action) => patch({ action })}
            />
          </Row>
          {config.action === "fix" && (
            <>
              <Row label="Model">
                <div className="min-w-0 [&>button]:h-8 [&>button]:w-full [&>button]:border [&>button]:border-edge [&>button]:bg-panel [&>button]:px-3 [&>button]:text-label [&>button>.truncate]:order-first [&>button>.truncate]:mr-auto">
                  <ModelPicker
                    providers={providers}
                    variant="field"
                    selection={config.workerModel}
                    onChange={(workerModel) => patch({ workerModel })}
                  />
                </div>
              </Row>
              <Row label="Parallel workers">
                <div className="flex items-center gap-2">
                  <Picker
                    label="Parallel workers"
                    variant="field"
                    className={trigger + " w-24"}
                    value={String(config.maxWorkers)}
                    options={workers}
                    onValueChange={(value) => patch({ maxWorkers: Number(value) })}
                  />
                  maximum per run
                </div>
              </Row>
            </>
          )}
        </div>
        {config.action === "fix" && (
          <div className={block}>
            <Row label="Required before marking an issue resolved">
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {checks.map((c) => (
                  <Checkbox
                    key={c}
                    checked={verification.includes(c)}
                    onCheckedChange={() => patch({ verification: toggle(verification, c) })}
                  >
                    {display(c)}
                  </Checkbox>
                ))}
              </div>
            </Row>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="px-6 text-label text-danger">
          {error}
        </p>
      )}
      <footer className="flex flex-wrap items-center shrink-0 gap-2 border-t border-dialog-line px-5 py-3">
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
    </DialogShell>
  );
}
