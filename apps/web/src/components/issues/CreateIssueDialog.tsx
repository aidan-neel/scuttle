import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  ExternalLink as ExternalLinkIcon,
  Image as ImageIcon,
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
import type { AgentId } from "@scuttle/shared/ids";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { ComposerDropOverlay, ComposerUploadStatus } from "@/components/home/ComposerEmbedNode.tsx";
import { COMPOSER_TYPING_PROPS } from "@/components/home/ComposerEditorField.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { MENU_ITEM_CLASS, MenuGroup, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { IssueDescriptionComposer, IssueDescriptionField } from "./IssueDescriptionEditor.tsx";
import { IssueDueDatePicker } from "./IssueDueDatePicker.tsx";
import { ISSUE_IMAGE_TYPES } from "./issueImages.ts";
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
  readonly defaultAgentId?: AgentId | undefined;
  readonly onCreated?: (issue: AgentIssue) => void;
  readonly returnFocus?: OpenerReturnFocus;
}

const freshAgentId = (agents: ReadonlyArray<Agent>, defaultAgentId: AgentId | undefined) =>
  defaultAgentId ?? agents[0]?.id;

const freshAssignee = (
  agents: ReadonlyArray<Agent>,
  defaultAgentId: AgentId | undefined,
): AgentIssueAssignee => {
  const agentId = freshAgentId(agents, defaultAgentId);
  return agentId ? { kind: "agent", agentId } : { kind: "unassigned" };
};

export function CreateIssueDialog({
  open,
  onOpenChange,
  agents,
  initialState,
  defaultAgentId,
  onCreated,
  returnFocus,
}: CreateIssueDialogProps) {
  const { createIssue } = useWorkspaceActions();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const [agentId, setAgentId] = useState<string>(freshAgentId(agents, defaultAgentId) ?? "");
  const [title, setTitle] = useState("");
  const [state, setState] = useState<AgentIssueState>(initialState);
  const [priority, setPriority] = useState<AgentIssuePriority>("normal");
  const [assignee, setAssignee] = useState<AgentIssueAssignee>(() =>
    freshAssignee(agents, defaultAgentId),
  );
  const [labels, setLabels] = useState<ReadonlyArray<string>>([]);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [createMore, setCreateMore] = useState(false);
  const [picked, setPicked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const description = useIssueDescription({ locked: submitting });
  const [error, setError] = useState<string | null>(null);

  const effectiveAgent =
    agents.find((a) => a.id === agentId) ??
    (defaultAgentId ? agents.find((a) => a.id === defaultAgentId) : undefined) ??
    agents[0] ??
    null;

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
  const showsStatus = error !== null || uploading || description.uploadError !== null;
  const dirty =
    picked ||
    title.trim().length > 0 ||
    description.snapshot.segments.length > 0 ||
    uploading ||
    labels.length > 0 ||
    dueDate !== null ||
    priority !== "normal";

  const startFresh = () => {
    setAgentId(freshAgentId(agents, defaultAgentId) ?? "");
    setAssignee(freshAssignee(agents, defaultAgentId));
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
    if (!effectiveAgent) {
      setError("Create a Scuttlehead first so issues belong to a project.");
      return;
    }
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
        createIssue(effectiveAgent.id, {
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

  const selectWorkspaceAgent = (nextAgent: Agent) => {
    const prevAgentId = effectiveAgent?.id;
    setPicked(true);
    setAgentId(nextAgent.id);
    setAssignee((prev) =>
      prev.kind === "agent" && prev.agentId === prevAgentId
        ? { kind: "agent", agentId: nextAgent.id }
        : prev,
    );
  };

  const openAgentWorkspace = (target: Agent) => {
    onOpenChange(false);
    void navigate({ to: "/bots/$agentId", params: { agentId: target.id } });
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
              {effectiveAgent ? (
                <Menu.Root modal={false}>
                  <Menu.Trigger className="inline-flex h-7 -ml-2 cursor-pointer items-center gap-1.5 rounded-control px-2 text-label font-medium text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus">
                    <BotIdenticon avatar={botAvatarFor(effectiveAgent)} size="sm" />
                    <span className="max-w-44 truncate">{effectiveAgent.name}</span>
                    <Icon icon={ChevronDownIcon} className="size-[0.8125rem] text-fg-faint" />
                  </Menu.Trigger>
                  <MenuPopup label="Scuttlehead workspace" align="start" className="min-w-56">
                    <MenuGroup label="Workspace">
                      {agents.map((agent) => {
                        const active = agent.id === effectiveAgent.id;
                        return (
                          <Menu.Item
                            key={agent.id}
                            onClick={() => selectWorkspaceAgent(agent)}
                            className={cn(MENU_ITEM_CLASS, active && "bg-selected text-fg")}
                          >
                            <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
                            <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                            <span className="max-w-24 truncate text-meta text-fg-faint">
                              {agent.projectName}
                            </span>
                            {active && (
                              <Icon icon={CheckIcon} className="size-[0.9375rem] text-fg-muted" />
                            )}
                          </Menu.Item>
                        );
                      })}
                    </MenuGroup>
                    <MenuSeparator />
                    <Menu.Item
                      onClick={() => openAgentWorkspace(effectiveAgent)}
                      className={MENU_ITEM_CLASS}
                    >
                      <Icon icon={ExternalLinkIcon} className="size-[0.9375rem] text-fg-muted" />
                      <span>Open {effectiveAgent.name}</span>
                    </Menu.Item>
                  </MenuPopup>
                </Menu.Root>
              ) : (
                <span className="text-label text-fg-muted">No Scuttlehead</span>
              )}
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
                  setAssignee(next);
                }}
              />
              <IssueDueDatePicker
                value={dueDate}
                onChange={setDueDate}
                className={COMPOSER_PILL_CLASS}
              />
              <IssueLabelsPicker labels={labels} onChange={setLabels} />
              <button
                type="button"
                tabIndex={0}
                disabled={submitting}
                onClick={() => fileInputRef.current?.click()}
                className={cn(COMPOSER_PILL_CLASS, "text-fg-muted")}
              >
                <Icon icon={ImageIcon} className="size-[0.9375rem] text-fg-muted" />
                <span>Images</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ISSUE_IMAGE_TYPES}
                aria-label="Attach images"
                className="hidden"
                onChange={(event) => void description.onFilesPicked(event)}
              />
            </div>
          </div>

          <footer className="flex min-h-14 shrink-0 flex-wrap items-center justify-end gap-x-3.5 gap-y-2 border-t border-dialog-line px-4 py-2 sm:px-6">
            <div
              className={cn("min-w-0 grow basis-full sm:basis-0", !showsStatus && "max-sm:hidden")}
            >
              {error ? (
                <DialogAlert message={error} />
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
              disabled={submitting || uploading || agents.length === 0 || title.trim().length === 0}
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
