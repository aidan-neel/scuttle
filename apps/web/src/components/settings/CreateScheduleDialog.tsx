import { X as XIcon } from "@mynaui/icons-react";
import { describeApiError, type ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { ScheduledTask, ThreadRuntime } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { type KeyboardEvent, type RefObject, useRef, useState } from "react";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogSettingRow,
  DialogSettings,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { readSettingsReturn, returnProjectId } from "@/lib/settingsReturn.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  buildCreateInput,
  buildUpdateInput,
  CRON_PRESETS,
  checkCron,
  type DraftResult,
  draftFromTask,
  emptyDraft,
  isNameMissing,
  type ScheduleDraft,
  type ScheduleKind,
  splitCron,
} from "./schedulesModel.ts";

const FIELD =
  "h-8 rounded-control bg-chrome px-2.5 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus";

const BLOCK =
  "relative flex flex-col gap-2 py-3 pr-1.5 before:absolute before:top-0 before:right-1.5 before:left-0 before:h-px before:bg-dialog-line";

const RUNTIME_OPTIONS: ReadonlyArray<PickerOption<ThreadRuntime>> = [
  { value: "local", label: "Local" },
  { value: "worktree", label: "Worktree" },
];

const KIND_OPTIONS: ReadonlyArray<{ readonly value: ScheduleKind; readonly label: string }> = [
  { value: "recurring", label: "Recurring" },
  { value: "once", label: "One-shot" },
];

type SaveRequest = (api: ScuttlePlatformApi) => Promise<ScheduledTask>;

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function KindSwitch({
  value,
  onChange,
}: {
  readonly value: ScheduleKind;
  readonly onChange: (next: ScheduleKind) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next = value === "recurring" ? "once" : "recurring";
    onChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-kind="${next}"]`)?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label="Schedule type"
      onKeyDown={onKeyDown}
      className="inline-flex h-7 items-center gap-0.5 rounded-control bg-fg/6 p-0.5"
    >
      {KIND_OPTIONS.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            data-kind={option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-6 cursor-pointer rounded-chip px-2.5 text-label outline-none transition-[background-color,color,box-shadow] duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              checked ? "bg-raised text-fg shadow-raised" : "text-fg-muted hover:text-fg",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function CronField({
  cron,
  onChange,
}: {
  readonly cron: string;
  readonly onChange: (next: string) => void;
}) {
  const normalized = splitCron(cron).join(" ");
  const hint = checkCron(cron);
  const valid = hint.kind === "valid";
  return (
    <div className={BLOCK}>
      <span className="text-label text-fg-muted">Repeat</span>
      <div className="flex flex-wrap gap-1.5">
        {CRON_PRESETS.map((preset) => {
          const active = preset.cron === normalized;
          return (
            <button
              key={preset.cron}
              type="button"
              tabIndex={0}
              aria-pressed={active}
              onClick={() => onChange(preset.cron)}
              className={cn(
                "h-6 cursor-pointer rounded-chip px-2 text-label outline-none transition-[background-color,color,box-shadow] duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
                active
                  ? "bg-primary/12 text-fg shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-primary)_40%,transparent)]"
                  : "text-fg-secondary shadow-[inset_0_0_0_1px_var(--color-edge)] hover:bg-(--wash) hover:text-fg",
              )}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
      <div className="flex items-start gap-2.5">
        <input
          type="text"
          value={cron}
          onChange={(event) => onChange(event.target.value)}
          aria-label="Cron expression"
          aria-invalid={!valid}
          placeholder="m h dom mon dow"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className={cn(FIELD, "w-40 shrink-0 font-mono")}
        />
        <span
          aria-live="polite"
          className={cn(
            "min-w-0 py-[0.4375rem] text-label text-pretty break-words",
            valid ? "text-fg-secondary" : "text-danger",
          )}
        >
          {valid ? hint.summary : hint.message}
        </span>
      </div>
    </div>
  );
}

function ScheduleForm({
  task,
  nameRef,
  onOpenChange,
  onSaved,
  onBusyChange,
}: {
  readonly task: ScheduledTask | null;
  readonly nameRef: RefObject<HTMLInputElement | null>;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved: (task: ScheduledTask) => void;
  readonly onBusyChange: (busy: boolean) => void;
}) {
  const projects = useWorkspaceSelector((state) => state.projects);
  const providers = useWorkspaceSelector((state) => state.providers);
  const selectedProjectId = useWorkspaceSelector((state) => state.selectedProjectId);
  const threads = useWorkspaceSelector((state) => state.threads);
  const agents = useWorkspaceSelector((state) => state.agents);
  const [draft, setDraft] = useState<ScheduleDraft>(() => {
    if (task !== null) return draftFromTask(task);
    const fromPage = returnProjectId(readSettingsReturn(), { threads, agents });
    const pageProject = projects.find((project) => project.id === fromPage)?.id;
    return emptyDraft(pageProject ?? selectedProjectId ?? projects[0]?.id ?? null);
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = task !== null;

  const patch = (next: Partial<ScheduleDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setError(null);
  };

  const projectOptions: ReadonlyArray<PickerOption<ProjectId>> = projects.map((project) => ({
    value: project.id,
    label: project.name,
  }));

  const prepare = (now: number): DraftResult<SaveRequest> => {
    if (task === null) {
      const built = buildCreateInput(draft, browserTimeZone(), now);
      return built.ok ? { ok: true, input: (api) => api.createScheduledTask(built.input) } : built;
    }
    const built = buildUpdateInput(draft, task, now);
    return built.ok
      ? { ok: true, input: (api) => api.updateScheduledTask(task.id, built.input) }
      : built;
  };

  const submit = async () => {
    if (saving) return;
    const request = prepare(Date.now());
    if (!request.ok) {
      setError(request.message);
      if (isNameMissing(draft)) nameRef.current?.focus();
      return;
    }
    setSaving(true);
    onBusyChange(true);
    setError(null);
    try {
      const saved = await request.input(await getPlatformApi());
      onSaved(saved);
      onBusyChange(false);
      onOpenChange(false);
    } catch (cause) {
      setError(describeApiError(cause, "Could not save the schedule."));
      setSaving(false);
      onBusyChange(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="px-5 pt-5 pb-3">
        <DialogTitle>{editing ? "Edit schedule" : "New schedule"}</DialogTitle>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <DialogSettings>
          <DialogSettingRow label="Name">
            <input
              type="text"
              value={draft.name}
              onChange={(event) => patch({ name: event.target.value })}
              placeholder="Nightly dependency check"
              aria-label="Name"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              ref={nameRef}
              className={cn(FIELD, "w-60")}
            />
          </DialogSettingRow>
          <DialogSettingRow label="Project">
            {draft.projectId === null ? (
              <span className="text-label text-fg-faint">Add a project first</span>
            ) : (
              <Picker
                label="Project"
                value={draft.projectId}
                options={projectOptions}
                onValueChange={(projectId) => patch({ projectId })}
                variant="field"
                disabled={editing}
              />
            )}
          </DialogSettingRow>
          <DialogSettingRow label="Schedule">
            <KindSwitch value={draft.kind} onChange={(kind) => patch({ kind })} />
          </DialogSettingRow>
          {draft.kind === "recurring" ? (
            <CronField cron={draft.cron} onChange={(cron) => patch({ cron })} />
          ) : (
            <DialogSettingRow label="Run at">
              <input
                type="datetime-local"
                value={draft.runAtLocal}
                onChange={(event) => patch({ runAtLocal: event.target.value })}
                aria-label="Run at"
                className={cn(FIELD, "w-60 font-mono [color-scheme:inherit]")}
              />
            </DialogSettingRow>
          )}
          <div className={BLOCK}>
            <span className="text-label text-fg-muted">Prompt</span>
            <textarea
              rows={4}
              value={draft.prompt}
              onChange={(event) => patch({ prompt: event.target.value })}
              placeholder="Check for outdated dependencies and open a PR with safe upgrades."
              aria-label="Prompt"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              className="w-full resize-none rounded-control bg-chrome p-2.5 text-label leading-5 text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus"
            />
          </div>
          <DialogSettingRow label="Runtime">
            <Picker
              label="Runtime"
              value={draft.runtime}
              options={RUNTIME_OPTIONS}
              onValueChange={(runtime) => patch({ runtime })}
              variant="field"
            />
          </DialogSettingRow>
          <DialogSettingRow label="Model">
            <div className="flex items-center gap-1">
              <ModelPicker
                providers={providers}
                selection={draft.modelSelection}
                onChange={(modelSelection) => patch({ modelSelection })}
                placeholder="Default model"
                variant="field"
                side="top"
                align="end"
              />
              {draft.modelSelection !== null && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Use the default model"
                  onClick={() => patch({ modelSelection: null })}
                >
                  <Icon icon={XIcon} />
                </Button>
              )}
            </div>
          </DialogSettingRow>
          <DialogSettingRow label="Exact timing">
            <Switch
              checked={draft.exactTiming}
              onCheckedChange={(exactTiming) => patch({ exactTiming })}
              aria-label="Exact timing"
            />
          </DialogSettingRow>
        </DialogSettings>
      </div>

      {error !== null && (
        <div className="px-5 pb-3">
          <DialogAlert message={error} wrap />
        </div>
      )}
      <DialogFooter>
        <div className="flex-1" />
        <Button
          type="button"
          variant="ghost"
          size="dialog"
          disabled={saving}
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="dialog"
          disabled={saving}
          className="font-medium"
        >
          {saving && <DotSpinner variant="working" label="Saving" />}
          {editing ? "Save changes" : "Create schedule"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CreateScheduleDialog({
  open,
  task,
  onOpenChange,
  onSaved,
  returnFocus,
}: {
  readonly open: boolean;
  readonly task: ScheduledTask | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved: (task: ScheduledTask) => void;
  readonly returnFocus?: OpenerReturnFocus;
}) {
  const busyRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!busyRef.current) onOpenChange(next);
      }}
      initialFocus={nameRef}
      {...(returnFocus
        ? { popupRef: returnFocus.popupRef, finalFocus: returnFocus.finalFocus }
        : {})}
      className="top-[8vh] max-h-[84vh] w-[min(32rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <ScheduleForm
        task={task}
        nameRef={nameRef}
        onOpenChange={onOpenChange}
        onSaved={onSaved}
        onBusyChange={(busy) => {
          busyRef.current = busy;
        }}
      />
    </DialogShell>
  );
}
