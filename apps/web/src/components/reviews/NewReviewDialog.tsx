import { describeApiError } from "@scuttle/client-runtime";
import type { ReviewSettings, ReviewSummary } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { type Ref, useEffect, useRef, useState } from "react";
import { usePullRequestList } from "@/components/pulls/usePullRequests.ts";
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
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { SegmentedControl, type SegmentOption } from "@/components/ui/SegmentedControl.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { BranchTargetField } from "./BranchTargetField.tsx";
import { DIALOG_FIELD } from "./dialogField.ts";
import { ModeChoice } from "./ModeChoice.tsx";
import { buildCreateInput, type NewReviewDraft, type TargetKind } from "./newReviewDraft.ts";
import { OptionalModelPicker } from "./OptionalModelPicker.tsx";
import { PullRequestTargetField } from "./PullRequestTargetField.tsx";
import { useReviewStore } from "./useReviews.ts";

const KIND_OPTIONS: ReadonlyArray<SegmentOption<TargetKind>> = [
  { value: "pull_request", label: "Pull request" },
  { value: "branch", label: "Branch" },
  { value: "uncommitted", label: "Uncommitted" },
];

interface NewReviewDialogProps {
  readonly open: boolean;
  readonly initialKind: TargetKind;
  readonly settings: ReviewSettings | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (review: ReviewSummary) => void;
  readonly returnFocus: OpenerReturnFocus;
}

function NewReviewForm({
  initialKind,
  settings,
  onOpenChange,
  onCreated,
  onBusyChange,
  pullRef,
  focusRef,
}: Omit<NewReviewDialogProps, "open" | "returnFocus"> & {
  readonly onBusyChange: (busy: boolean) => void;
  readonly pullRef: Ref<HTMLInputElement>;
  readonly focusRef: Ref<HTMLTextAreaElement>;
}) {
  const store = useReviewStore();
  const workspace = useWorkspaceTarget();
  const { loadBranches } = useWorkspaceActions();
  const allProjects = useWorkspaceSelector((state) => state.projects);
  const selectedProjectId = useWorkspaceSelector((state) => state.selectedProjectId);
  const branchesByProject = useWorkspaceSelector((state) => state.branchesByProject);
  const projects = allProjects.filter((project) => project.isGitRepo);
  const pulls = usePullRequestList(projects);
  const [draft, setDraft] = useState<NewReviewDraft>(() => ({
    projectId:
      (projects.find((project) => project.id === selectedProjectId) ?? projects[0])?.id ?? null,
    kind: initialKind,
    pullQuery: "",
    baseRef: null,
    headRef: null,
    stagedOnly: false,
    mode: settings?.mode ?? "flash",
    modelSelection: null,
    instructions: "",
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { projectId } = draft;
  const branches = projectId === null ? [] : (branchesByProject[projectId] ?? []);
  const entries =
    pulls.state.kind === "ready"
      ? pulls.state.entries.filter((entry) => entry.projectId === projectId)
      : [];

  useEffect(() => {
    if (projectId === null) return;
    void loadBranches(projectId).catch(() => undefined);
  }, [projectId, loadBranches]);

  const patch = (next: Partial<NewReviewDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setError(null);
  };

  const projectOptions: ReadonlyArray<PickerOption<ProjectId>> = projects.map((project) => ({
    value: project.id,
    label: project.name,
  }));

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    onBusyChange(true);
    setError(null);
    try {
      const built = await buildCreateInput(draft, {
        pulls: entries,
        branches,
        readPull: async (input) => (await getPlatformApi(workspace)).readPr(input),
      });
      if (built.ok) {
        const review = await store.create(built.input);
        onBusyChange(false);
        onCreated(review);
        return;
      }
      setError(built.message);
    } catch (cause) {
      setError(describeApiError(cause, "Could not start the review."));
    }
    setSaving(false);
    onBusyChange(false);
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
        <DialogTitle>New review</DialogTitle>
      </div>

      <DialogBody>
        <div className="flex flex-col gap-3 pt-1.5 pr-4 pb-4 pl-5">
          <SegmentedControl
            label="What to review"
            size="lg"
            value={draft.kind}
            options={KIND_OPTIONS}
            onValueChange={(kind) => patch({ kind })}
          />
          {draft.kind === "pull_request" && (
            <PullRequestTargetField
              entries={entries}
              loading={pulls.refreshing || pulls.state.kind === "loading"}
              query={draft.pullQuery}
              onChange={(pullQuery) => patch({ pullQuery })}
              inputRef={pullRef}
            />
          )}
          {draft.kind === "branch" && (
            <BranchTargetField
              branches={branches}
              baseRef={draft.baseRef}
              headRef={draft.headRef}
              onChange={patch}
            />
          )}
          {draft.kind === "uncommitted" && (
            <label className="flex h-8 cursor-pointer items-center justify-between gap-3 text-label text-fg-muted">
              Staged changes only
              <Switch
                checked={draft.stagedOnly}
                onCheckedChange={(stagedOnly) => patch({ stagedOnly })}
                aria-label="Staged changes only"
              />
            </label>
          )}
        </div>

        <DialogSettings>
          <DialogSettingRow label="Project">
            {projectId === null ? (
              <span className="text-label text-fg-faint">Add a Git project first</span>
            ) : (
              <Picker
                label="Project"
                value={projectId}
                options={projectOptions}
                onValueChange={(next) =>
                  patch({ projectId: next, pullQuery: "", baseRef: null, headRef: null })
                }
                variant="field"
              />
            )}
          </DialogSettingRow>
          <DialogSettingRow label="Model">
            <OptionalModelPicker
              selection={draft.modelSelection}
              fallback="Use default"
              side="top"
              onChange={(modelSelection) => patch({ modelSelection })}
            />
          </DialogSettingRow>
        </DialogSettings>

        <div className="flex flex-col gap-3 pt-3 pr-4 pb-4 pl-5">
          <ModeChoice value={draft.mode} onChange={(mode) => patch({ mode })} />
          <textarea
            ref={focusRef}
            value={draft.instructions}
            onChange={(event) => patch({ instructions: event.target.value })}
            placeholder="Anything to focus on? (optional)"
            aria-label="Focus instructions"
            autoComplete="off"
            className={cn(DIALOG_FIELD, "field-sizing-content max-h-36 min-h-16 resize-none py-2")}
          />
        </div>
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
          morphWidth={false}
          disabled={saving || projectId === null}
          className="w-[7rem]"
        >
          {saving ? <DotSpinner variant="working" label="Starting" /> : "Start review"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NewReviewDialog({
  open,
  onOpenChange,
  returnFocus,
  ...form
}: NewReviewDialogProps) {
  const busyRef = useRef(false);
  const pullRef = useRef<HTMLInputElement>(null);
  const focusRef = useRef<HTMLTextAreaElement>(null);

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!busyRef.current) onOpenChange(next);
      }}
      initialFocus={() => pullRef.current ?? focusRef.current ?? true}
      popupRef={returnFocus.popupRef}
      finalFocus={returnFocus.finalFocus}
      className="top-[7vh] max-h-[86vh] w-[min(33rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <NewReviewForm
        {...form}
        onOpenChange={onOpenChange}
        pullRef={pullRef}
        focusRef={focusRef}
        onBusyChange={(busy) => {
          busyRef.current = busy;
        }}
      />
    </DialogShell>
  );
}
