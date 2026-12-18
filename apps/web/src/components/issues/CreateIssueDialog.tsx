import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  Folder as FolderIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  Agent,
  AgentIssue,
  AgentIssueAssignee,
  AgentIssuePriority,
  AgentIssueState,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import { ComposerDropOverlay, ComposerUploadStatus } from "@/components/home/ComposerEmbedNode.tsx";
import { COMPOSER_TYPING_PROPS } from "@/components/home/ComposerEditorField.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuGroup, MenuPopup } from "@/components/ui/Menu.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { IssueDescriptionComposer, IssueDescriptionField } from "./IssueDescriptionEditor.tsx";
import { IssueDueDatePicker } from "./IssueDueDatePicker.tsx";
import {
  COMPOSER_PILL_CLASS,
  IssueAssigneePicker,
  IssueLabelsPicker,
  IssuePriorityPicker,
  IssueStatePicker,
} from "./IssuePropertyPickers.tsx";
import { useIssueDescription } from "./useIssueDescription.ts";

interface CreateIssueDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly agents: ReadonlyArray<Agent>;
  readonly initialState: AgentIssueState;
  readonly defaultProjectId?: ProjectId | undefined;
  readonly onCreated?: (issue: AgentIssue) => void;
  readonly returnFocus?: OpenerReturnFocus;
}

export function CreateIssueDialog({
  open,
  onOpenChange,
  agents,
  initialState,
  defaultProjectId,
  onCreated,
  returnFocus,
}: CreateIssueDialogProps) {
  const { createIssue } = useWorkspaceActions();
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const projects = useWorkspaceSelector((s) => s.projects);
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const initialProjectId = selectedProjectId ?? defaultProjectId ?? projects[0]?.id;
  const [projectId, setProjectId] = useState(initialProjectId);
  const project = projects.find((item) => item.id === projectId);
  const projectAgent = project && agents.find((agent) => agent.projectId === project.id);
  const [title, setTitle] = useState("");
  const [state, setState] = useState<AgentIssueState>(initialState);
  const [priority, setPriority] = useState<AgentIssuePriority>("normal");
  const [assigneeOverride, setAssigneeOverride] = useState<AgentIssueAssignee | null>(null);
  const assignee: AgentIssueAssignee =
    assigneeOverride ??
    (projectAgent ? { kind: "agent", agentId: projectAgent.id } : { kind: "unassigned" });
  const [labels, setLabels] = useState<ReadonlyArray<string>>([]);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [createMore, setCreateMore] = useState(false);
  const [picked, setPicked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const description = useIssueDescription({ locked: submitting });
  const [error, setError] = useState<string | null>(null);

  const resetForm = (nextState: AgentIssueState) => {
    setPicked(false);
    setTitle("");
    setState(nextState);
    setPriority("normal");
    setLabels([]);
    setDueDate(null);
    setError(null);
  };

  const uploading = description.uploadingCount > 0;
  const showsStatus =
    !projectAgent || error !== null || uploading || description.uploadError !== null;
  const dirty =
    picked ||
    title.trim().length > 0 ||
    description.snapshot.segments.length > 0 ||
    uploading ||
    labels.length > 0 ||
    dueDate !== null ||
    priority !== "normal";

  const startFresh = () => {
    setProjectId(initialProjectId);
    setAssigneeOverride(null);
    resetForm(initialState);
  };

  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) setError(null);
    if (open && !dirty) startFresh();
  }

  const discardDraft = () => {
    description.discard();
    startFresh();
    onOpenChange(false);
  };

  const submitIssue = async () => {
    if (submitting || uploading) return;
    const trimmed = title.trim();
    if (!projectAgent) return;
    if (trimmed.length === 0) {
      setError("Title is required.");
      titleInputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const draft = description.read();
      const created = await description.submitImages(draft.attachmentIds, () =>
        createIssue(projectAgent.id, {
          title: trimmed,
          description: draft.description,
          state,
          priority,
          assignee,
          labels: [...labels],
          ...(dueDate !== null ? { dueDate } : {}),
          ...(draft.attachmentIds.length > 0 ? { attachmentIds: draft.attachmentIds } : {}),
          actor: "user",
        }),
      );
      description.clear();
      description.clearUploadError();
      if (createMore) {
        setTitle("");
        setLabels([]);
        setDueDate(null);
        setError(null);
        requestAnimationFrame(() => titleInputRef.current?.focus());
      } else {
        resetForm(initialState);
        onOpenChange(false);
        onCreated?.(created);
      }
    } catch (err) {
      setError(describeApiError(err, "Failed to create issue."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitIssue();
  };

  // Runs in the capture phase so a focused pill never sees the Enter and reopens its menu. Portaled
  // menus, popovers and the image preview bubble here through React, so the DOM check skips them.
  const submitOnModEnter = (event: KeyboardEvent<HTMLDivElement>) => {
    const modEnter =
      (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === "Enter";
    if (!modEnter || event.nativeEvent.isComposing) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    void submitIssue();
  };

  const selectProject = (id: ProjectId) => {
    setPicked(true);
    setProjectId(id);
    if (assignee.kind === "agent" && assignee.agentId === projectAgent?.id) {
      setAssigneeOverride(null);
    }
  };

  return (
    <IssueDescriptionComposer controller={description}>
      <DialogShell
        open={open}
        onOpenChange={(next) => {
          if (submitting && !next) return;
          onOpenChange(next);
        }}
        initialFocus={titleInputRef}
        {...(returnFocus
          ? { popupRef: returnFocus.popupRef, finalFocus: returnFocus.finalFocus }
          : {})}
        onKeyDownCapture={submitOnModEnter}
        className="top-[12vh] max-h-[calc(88dvh-0.75rem)] w-[min(43rem,calc(100vw-2rem))]"
      >
        <form
          onSubmit={handleSubmit}
          {...description.dropHandlers}
          className="relative flex min-h-0 flex-col"
        >
          <header className="flex shrink-0 items-center justify-between gap-3 px-6 pt-5 pb-3">
            <div className="flex min-w-0 items-center gap-2">
              <Menu.Root modal={false}>
                <Menu.Trigger
                  aria-label={`Project, ${project?.name ?? "Select project"}`}
                  className="inline-flex h-7 -ml-2 cursor-pointer items-center gap-1.5 rounded-control px-2 text-label font-medium text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
                >
                  <Icon icon={FolderIcon} className="size-[0.9375rem] text-fg-muted" />
                  <span className="max-w-44 truncate">{project?.name ?? "Select project"}</span>
                  <Icon icon={ChevronDownIcon} className="size-[0.8125rem] text-fg-faint" />
                </Menu.Trigger>
                <MenuPopup label="Projects" align="start" className="min-w-56">
                  <MenuGroup label="Projects">
                    {projects.map((item) => {
                      const active = item.id === projectId;
                      return (
                        <Menu.Item
                          key={item.id}
                          onClick={() => selectProject(item.id)}
                          className={cn(MENU_ITEM_CLASS, active && "bg-selected text-fg")}
                        >
                          <Icon icon={FolderIcon} className="size-[0.9375rem] text-fg-muted" />
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          {active && (
                            <Icon icon={CheckIcon} className="size-[0.9375rem] text-fg-muted" />
                          )}
                        </Menu.Item>
                      );
                    })}
                  </MenuGroup>
                </MenuPopup>
              </Menu.Root>
              <Icon icon={ChevronRightIcon} className="size-[0.9375rem] shrink-0 text-fg-faint" />
              <Dialog.Title className="font-display text-label font-medium text-fg">
                New issue
              </Dialog.Title>
            </div>
            <Dialog.Close
              aria-label="Close"
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="group/close -mr-1.5 size-7 shrink-0"
                />
              }
            >
              <Icon
                icon={XIcon}
                className="size-4 text-fg-muted transition-colors duration-(--dur-hover) group-hover/close:text-fg"
              />
            </Dialog.Close>
          </header>

          <div className="flex min-h-0 flex-col overflow-y-auto px-6 pt-2 pb-5">
            <input
              ref={titleInputRef}
              type="text"
              aria-label="Issue title"
              {...COMPOSER_TYPING_PROPS}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error !== null) setError(null);
              }}
              placeholder="Issue title"
              className="w-full bg-transparent font-display text-[1.25rem] leading-snug font-medium tracking-[-0.015em] text-fg outline-none placeholder:text-fg-faint"
            />
            <IssueDescriptionField controller={description} />

            {labels.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {labels.map((label) => (
                  <span
                    key={label}
                    className="inline-flex h-6 items-center gap-1 rounded-chip border border-edge bg-panel/70 pr-1 pl-2 text-meta text-fg-secondary"
                  >
                    <span>{label}</span>
                    <button
                      type="button"
                      tabIndex={0}
                      aria-label={`Remove ${label}`}
                      onClick={() => setLabels((prev) => prev.filter((item) => item !== label))}
                      className="grid size-3.5 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
                    >
                      <Icon icon={XIcon} className="size-[0.6875rem]" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-2">
              <IssueStatePicker
                value={state}
                onChange={(next) => {
                  setPicked(true);
                  setState(next);
                }}
              />
              <IssuePriorityPicker value={priority} onChange={setPriority} />
              <IssueAssigneePicker
                assignee={assignee}
                agents={agents}
                onChange={(next) => {
                  setPicked(true);
                  setAssigneeOverride(next);
                }}
              />
              <IssueDueDatePicker
                value={dueDate}
                onChange={setDueDate}
                className={COMPOSER_PILL_CLASS}
              />
              <IssueLabelsPicker labels={labels} onChange={setLabels} />
            </div>
          </div>

          <footer className="flex min-h-14 shrink-0 flex-wrap items-center justify-end gap-x-3.5 gap-y-2 border-t border-dialog-line px-4 py-2 sm:px-6">
            <div
              className={cn("min-w-0 grow basis-full sm:basis-0", !showsStatus && "max-sm:hidden")}
            >
              {error ? (
                <DialogAlert message={error} />
              ) : !projectAgent ? (
                <span className="text-meta text-fg-muted">No agent in this project</span>
              ) : uploading || description.uploadError !== null ? (
                <div className="-mx-2">
                  <ComposerUploadStatus
                    uploadingCount={description.uploadingCount}
                    uploadError={description.uploadError}
                    onDismissError={description.clearUploadError}
                    messageClassName="sm:truncate"
                  />
                </div>
              ) : (
                <span className="text-meta text-fg-faint">
                  {IS_MAC ? "⌘↵ to create" : "Ctrl+Enter to create"}
                </span>
              )}
            </div>
            {dirty && (
              <Button
                type="button"
                variant="ghost"
                size="dialog"
                disabled={submitting || uploading}
                onClick={discardDraft}
              >
                Discard
              </Button>
            )}
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 select-none">
              <Switch
                checked={createMore}
                onCheckedChange={setCreateMore}
                aria-label="Create more"
              />
              <span className="text-label text-fg-muted">Create more</span>
            </label>
            <Button
              type="submit"
              variant="primary"
              size="dialog"
              disabled={submitting || uploading || !projectAgent || title.trim().length === 0}
            >
              {submitting ? "Creating…" : "Create issue"}
            </Button>
          </footer>
          <ComposerDropOverlay
            active={description.dragging}
            accepts="PNG, JPEG, GIF, or WebP images"
            className="rounded-dialog bg-dialog"
          />
        </form>
      </DialogShell>
    </IssueDescriptionComposer>
  );
}
