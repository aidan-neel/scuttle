import { X as XIcon } from "@mynaui/icons-react";
import { describeApiError, type ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { ScheduledTask, Thread, ThreadRuntime } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { type RefObject, useRef, useState } from "react";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogBody,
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
import { SegmentedControl, type SegmentOption } from "@/components/ui/SegmentedControl.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { readSettingsReturn, returnProjectId } from "@/lib/settingsReturn.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { RepeatField } from "./RepeatField.tsx";
import {
  buildCreateInput,
  buildUpdateInput,
  type DraftResult,
  draftFromTask,
  emptyDraft,
  isNameMissing,
  type ScheduleDraft,
  type ScheduleKind,
} from "./schedulesModel.ts";

const TEXT_FIELD =
  "w-full rounded-control bg-fg/5 shadow-raised px-3 text-body text-fg caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint hover:bg-fg/7 focus-visible:bg-fg/7";

const RUNTIME_OPTIONS: ReadonlyArray<PickerOption<ThreadRuntime>> = [
  { value: "local", label: "Local" },
  { value: "worktree", label: "Worktree" },
];

const KIND_OPTIONS: ReadonlyArray<SegmentOption<ScheduleKind>> = [
  { value: "recurring", label: "Recurring" },
  { value: "once", label: "One-shot" },
];

type SaveRequest = (api: ScuttlePlatformApi) => Promise<ScheduledTask>;

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function ScheduleForm({
  task,
  thread,
  nameRef,
  onOpenChange,
  onSaved,
  onBusyChange,
}: {
  readonly task: ScheduledTask | null;
  readonly thread: Thread | undefined;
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
    if (thread !== undefined) return emptyDraft(thread.projectId);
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
      return built.ok
        ? {
            ok: true,
            input: (api) =>
              api.createScheduledTask({
                ...built.input,
                ...(thread === undefined ? {} : { threadId: thread.id }),
              }),
          }
        : built;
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
      <div className="flex h-11 shrink-0 items-center pt-1 pl-5">
        <DialogTitle>{editing ? "Edit schedule" : "New schedule"}</DialogTitle>
      </div>

      <DialogBody>
        <div className="flex flex-col gap-2 pt-1.5 pr-4 pb-4 pl-5">
          <input
            type="text"
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
            placeholder="Schedule name"
            aria-label="Name"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            ref={nameRef}
            className={cn(TEXT_FIELD, "h-9 shrink-0 font-medium")}
          />
          <textarea
            value={draft.prompt}
            onChange={(event) => patch({ prompt: event.target.value })}
            placeholder="Prompt to run each time"
            aria-label="Prompt"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className={cn(TEXT_FIELD, "field-sizing-content max-h-48 min-h-23 resize-none py-2")}
          />
        </div>

        <DialogSettings>
          <DialogSettingRow label="Schedule">
            <SegmentedControl
              label="Schedule type"
              size="lg"
              value={draft.kind}
              options={KIND_OPTIONS}
              onValueChange={(kind) => patch({ kind })}
            />
          </DialogSettingRow>
          {draft.kind === "recurring" ? (
            <RepeatField cron={draft.cron} onChange={(cron) => patch({ cron })} />
          ) : (
            <DialogSettingRow label="Run at">
              <input
                type="datetime-local"
                value={draft.runAtLocal}
                onChange={(event) => patch({ runAtLocal: event.target.value })}
                aria-label="Run at"
                className="h-8 rounded-control bg-fg/7 shadow-raised pr-2.5 pl-3 text-body text-fg tabular-nums outline-none transition-colors duration-(--dur-hover) hover:bg-fg/10 focus-visible:shadow-focus"
              />
            </DialogSettingRow>
          )}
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
                  tabIndex={0}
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
      </DialogBody>

      {error !== null && (
        <div className="px-5 py-2.5">
          <DialogAlert message={error} wrap />
        </div>
      )}
      <DialogFooter>
        <div className="flex-1" />
        <Button
          type="button"
          tabIndex={0}
          variant="ghost"
          size="dialog"
          disabled={saving}
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          tabIndex={0}
          variant="primary"
          size="dialog"
          disabled={saving}
          className="px-3.5"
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
  thread,
  onOpenChange,
  onSaved,
  returnFocus,
}: {
  readonly open: boolean;
  readonly task: ScheduledTask | null;
  /** Runs a new schedule in this thread. */
  readonly thread?: Thread | undefined;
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
      className="top-[8vh] max-h-[84vh] w-[min(30rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <ScheduleForm
        task={task}
        thread={thread}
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
