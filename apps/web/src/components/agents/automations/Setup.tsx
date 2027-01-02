import { Menu } from "@base-ui/react/menu";
import { createScuttleApiClient } from "@scuttle/client-runtime";
import {
  AgentIssueState,
  type Agent,
  type Automation,
  type ScheduledTask,
  type ProjectGithubSync,
} from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { useEffect, useState } from "react";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Checkbox } from "@/components/ui/Checkbox.tsx";
import { DialogShell, DialogTitle, DialogCloseButton } from "@/components/ui/DialogShell.tsx";
import { Picker, PillChevron, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { ClockCircle, GitPullRequest, List } from "@mynaui/icons-react";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { usePlatformEvents } from "@/lib/platformEvents.ts";
import { hourText, preview, localTime, dayText } from "./scheduleView.ts";

const field =
  "h-8 min-w-0 rounded-control bg-fg/7 px-2.5 text-body text-fg outline-none placeholder:text-fg-muted focus-visible:shadow-focus";
const rule =
  "flex flex-wrap items-center gap-2.5 text-body text-fg-secondary [&>svg]:mr-0.5 [&>svg]:size-4 [&>svg]:text-fg-muted [&>button]:max-w-full";
const checks = ["tests", "typecheck", "screenshot"] as const;
const actions = [
  { value: "triage", label: "Triage only" },
  { value: "comment", label: "Label and comment" },
  { value: "fix", label: "Fix and open a PR" },
] as const;
const hours = Array.from({ length: 25 }, (_, i) => ({
  value: String(i),
  label: i === 24 ? "24:00" : hourText(i),
}));
const workers = Array.from({ length: 16 }, (_, i) => ({
  value: String(i + 1),
  label: i === 0 ? "1 worker" : `${i + 1} workers`,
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
  agents,
  agent: initial,
  task,
  now,
  busy,
  error,
  cancel,
  save,
}: {
  agents: readonly Agent[];
  agent: Agent;
  task: ScheduledTask | null;
  now: Date;
  busy: boolean;
  error: string;
  cancel: () => void;
  save: (fields: { name: string; automation: Automation; timezone: string }) => void;
}) {
  const providers = useWorkspaceSelector((s) => s.providers);

  const [name, setName] = useState(task?.name ?? "Issue triage");
  const [timezone, zone] = useState(
    task?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const [config, set] = useState<Automation>(
    () =>
      task?.automation ?? {
        agentId: initial.id,
        cadence: { kind: "interval", hours: 6 },
        start: 8,
        end: 21,
        scuttle: { states: ["backlog", "todo"], labels: [] },
        github: null,
        action: "fix",
        workerModel: initial.modelSelection,
        maxWorkers: 2,
        verification: checks,
      },
  );
  const agent = agents.find((a) => a.id === config.agentId) ?? initial;
  const sync = useSync(agent.projectId);
  const remote =
    sync?.projectId === agent.projectId && sync.enabled && sync.status.kind === "synced"
      ? sync.status.repo
      : null;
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
      <div className="min-h-0 overflow-y-auto overscroll-contain px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pt-6 pb-8">
          <input
            aria-label="Name"
            className="min-w-0 flex-1 basis-56 rounded-control bg-transparent text-2xl font-medium tracking-tight text-fg outline-none placeholder:text-fg-muted focus-visible:shadow-focus"
            value={name}
            placeholder="Automation name"
            maxLength={160}
            onChange={(e) => setName(e.target.value)}
          />
          {task ? (
            <span className="flex items-center gap-2 text-body">
              <BotIdenticon avatar={botAvatarFor(agent)} size="row" />
              {agent.name}
            </span>
          ) : (
            <Picker
              label="Captain"
              variant="field"
              className="max-w-56"
              value={agent.id}
              options={agents.map((a) => ({
                value: a.id,
                label: a.name,
                icon: <BotIdenticon avatar={botAvatarFor(a)} size="row" />,
              }))}
              onValueChange={(agentId) => {
                const next = agents.find((a) => a.id === agentId);
                if (!next) return;
                if (next.projectId !== agent.projectId) {
                  git("");
                  patch({ agentId, github: null });
                } else patch({ agentId });
              }}
            />
          )}
        </div>
        <div className="flex flex-col gap-4 pb-7">
          <div className={rule}>
            <Icon icon={ClockCircle} /> Every
            <Picker
              variant="field"
              label="Repeat every"
              value={cadence.kind === "cron" ? "cron" : String(cadence.hours)}
              options={[
                ...intervals.map((h) => ({ value: String(h), label: `${h} hours` })),
                { value: "cron", label: "Custom cron" },
              ]}
              onValueChange={(value) => {
                const interval = intervals.find((h) => String(h) === value);
                patch({
                  cadence: interval
                    ? { kind: "interval", hours: interval }
                    : { kind: "cron", expression: plan.cron },
                });
              }}
            />
            {cadence.kind === "cron" && (
              <input
                aria-label="Cron expression"
                className={field + " w-36 font-mono"}
                value={cadence.expression}
                onChange={(e) => patch({ cadence: { kind: "cron", expression: e.target.value } })}
              />
            )}
            from
            <Picker
              label="Start hour"
              variant="field"
              className="tabular-nums"
              value={String(config.start)}
              options={hours.slice(0, 24)}
              onValueChange={(v) => patch({ start: Number(v) })}
            />
            to
            <Picker
              label="End hour"
              variant="field"
              className="tabular-nums"
              value={String(config.end)}
              options={hours.slice(1)}
              onValueChange={(v) => patch({ end: Number(v) })}
            />
            <Picker
              label="Time zone"
              variant="field"
              className="max-w-44!"
              value={timezone}
              options={(zones.includes(timezone) ? zones : [timezone, ...zones]).map((value) => ({
                value,
                label: value.replaceAll("_", " "),
              }))}
              onValueChange={zone}
            />
          </div>
          {plan.error && (
            <p role="alert" className="text-label text-danger">
              {plan.error}
            </p>
          )}
          <div className={rule}>
            <Icon icon={List} /> For
            <Menu.Root>
              <Menu.Trigger className={pillTriggerClass(undefined, "field")}>
                {scuttle
                  ? github
                    ? "Scuttle and GitHub"
                    : "Scuttle"
                  : github
                    ? "GitHub"
                    : "Select source"}
                <PillChevron />
              </Menu.Trigger>
              <MenuPopup label="Issue sources">
                <Menu.CheckboxItem
                  className={MENU_ITEM_CLASS}
                  closeOnClick={false}
                  checked={!!scuttle}
                  onCheckedChange={() =>
                    patch({ scuttle: scuttle ? null : { states: ["backlog", "todo"], labels: [] } })
                  }
                >
                  Scuttle<Menu.CheckboxItemIndicator>✓</Menu.CheckboxItemIndicator>
                </Menu.CheckboxItem>
                <Menu.CheckboxItem
                  className={MENU_ITEM_CLASS}
                  closeOnClick={false}
                  disabled={!remote && !github}
                  checked={!!github}
                  onCheckedChange={() =>
                    patch({ github: github || !remote ? null : { ...remote, labels: [] } })
                  }
                >
                  GitHub<Menu.CheckboxItemIndicator>✓</Menu.CheckboxItemIndicator>
                </Menu.CheckboxItem>
              </MenuPopup>
            </Menu.Root>
            {scuttle && (
              <>
                issues in
                <Menu.Root>
                  <Menu.Trigger className={pillTriggerClass("max-w-52!", "field")}>
                    <span className="truncate">
                      {scuttle.states.map(display).join(", ") || "Select states"}
                    </span>
                    <PillChevron />
                  </Menu.Trigger>
                  <MenuPopup label="Issue states">
                    {AgentIssueState.literals.map((state) => (
                      <Menu.CheckboxItem
                        className={MENU_ITEM_CLASS}
                        closeOnClick={false}
                        checked={scuttle.states.includes(state)}
                        onCheckedChange={() =>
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
                  className={field + " w-28"}
                  aria-label="Scuttle labels, comma separated"
                  placeholder="Any label"
                  value={localLabels}
                  onChange={(e) => local(e.target.value)}
                />
              </>
            )}
          </div>
          {github && (
            <div className={rule + " pl-7"}>
              <span className="truncate">
                {github.owner}/{github.repo}
              </span>
              <input
                className={field + " w-28"}
                aria-label="GitHub labels, comma separated"
                placeholder="Any label"
                value={remoteLabels}
                onChange={(e) => git(e.target.value)}
              />
              {!remote && <span role="alert">Sync this repository to continue.</span>}
            </div>
          )}
          <div className={rule}>
            <Icon icon={GitPullRequest} />
            <Picker
              label="Allowed actions"
              variant="field"
              value={config.action}
              options={actions}
              onValueChange={(action) => patch({ action })}
            />
            {config.action === "fix" && (
              <>
                with
                <div className="min-w-0 max-w-52 [&>button]:h-8 [&>button]:max-w-full [&>button]:bg-fg/7">
                  <ModelPicker
                    providers={providers}
                    variant="field"
                    selection={config.workerModel}
                    onChange={(workerModel) => patch({ workerModel })}
                  />
                </div>
                <Picker
                  label="Parallel workers"
                  variant="field"
                  value={String(config.maxWorkers)}
                  options={workers}
                  onValueChange={(value) => patch({ maxWorkers: Number(value) })}
                />
              </>
            )}
          </div>
        </div>
        {config.action === "fix" && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-dialog-line py-5 text-label">
            <span className="mr-auto text-fg-muted max-sm:w-full">Required</span>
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
        )}
      </div>
      {error && (
        <p role="alert" className="px-6 text-label text-danger">
          {error}
        </p>
      )}
      <footer className="flex flex-wrap justify-end items-center shrink-0 gap-2 border-t border-dialog-line px-5 py-3">
        {plan.runs[0] && (
          <span className="mr-auto flex items-center gap-2 text-label text-fg-muted max-sm:mb-2 max-sm:w-full">
            <Icon icon={ClockCircle} className="size-4" />
            Next run{" "}
            {dayText(plan.runs[0], timezone, now) === "Today"
              ? ""
              : dayText(plan.runs[0], timezone, now)}{" "}
            at {localTime(plan.runs[0], timezone, true)}
          </span>
        )}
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
