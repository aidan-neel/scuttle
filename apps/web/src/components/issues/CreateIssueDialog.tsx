import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  ExternalLink as ExternalLinkIcon,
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
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { MENU_ITEM_CLASS, MenuGroup, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import {
  IssueAssigneePicker,
  IssueDueDatePicker,
  IssueLabelsPicker,
  IssuePriorityPicker,
  IssueStatePicker,
} from "./IssuePropertyPickers.tsx";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

interface CreateIssueDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly agents: ReadonlyArray<Agent>;
  readonly initialState: AgentIssueState;
  readonly defaultAgentId?: AgentId | undefined;
  readonly onCreated?: (issue: AgentIssue) => void;
}

export function CreateIssueDialog({
  open,
  onOpenChange,
  agents,
  initialState,
  defaultAgentId,
  onCreated,
}: CreateIssueDialogProps) {
  const { createIssue } = useWorkspaceActions();
  const navigate = useNavigate();
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const [agentId, setAgentId] = useState<string>(defaultAgentId ?? agents[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [state, setState] = useState<AgentIssueState>(initialState);
  const [priority, setPriority] = useState<AgentIssuePriority>("normal");
  const [assignee, setAssignee] = useState<AgentIssueAssignee>(() =>
    defaultAgentId
      ? { kind: "agent", agentId: defaultAgentId }
      : agents[0]
        ? { kind: "agent", agentId: agents[0].id }
        : { kind: "unassigned" },
  );
  const [labels, setLabels] = useState<ReadonlyArray<string>>([]);
  const [dueDate, setDueDate] = useState("");
  const [createMore, setCreateMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveAgent =
    agents.find((a) => a.id === agentId) ??
    (defaultAgentId ? agents.find((a) => a.id === defaultAgentId) : undefined) ??
    agents[0] ??
    null;

  const resetForm = (nextState: AgentIssueState) => {
    setTitle("");
    setDescription("");
    setState(nextState);
    setPriority("normal");
    setLabels([]);
    setDueDate("");
    setError(null);
  };

  const submitIssue = async () => {
    const trimmed = title.trim();
    if (!effectiveAgent) {
      setError("Create an agent first so issues belong to a project.");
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
      const created = await createIssue(effectiveAgent.id, {
        title: trimmed,
        description: description.trim(),
        state,
        priority,
        assignee,
        labels: [...labels],
        ...(dueDate.trim().length > 0 ? { dueDate: dueDate.trim() } : {}),
        actor: "user",
      });
      if (createMore) {
        setTitle("");
        setDescription("");
        setLabels([]);
        setDueDate("");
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

  const handleComposerKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void submitIssue();
    }
  };

  const selectWorkspaceAgent = (nextAgent: Agent) => {
    const prevAgentId = effectiveAgent?.id;
    setAgentId(nextAgent.id);
    setAssignee((prev) =>
      prev.kind === "agent" && prev.agentId === prevAgentId
        ? { kind: "agent", agentId: nextAgent.id }
        : prev,
    );
  };

  const openAgentWorkspace = (target: Agent) => {
    onOpenChange(false);
    void navigate({ to: "/agents/$agentId", params: { agentId: target.id } });
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (next) setState(initialState);
        onOpenChange(next);
      }}
      className="top-[12vh] w-[min(43rem,calc(100vw-2rem))]"
    >
      <form onSubmit={handleSubmit} className="flex flex-col">
        <header className="flex items-center justify-between gap-3 px-6 pt-5 pb-3">
          <div className="flex min-w-0 items-center gap-2">
            {effectiveAgent ? (
              <Menu.Root>
                <Menu.Trigger className="inline-flex h-7 -ml-2 cursor-pointer items-center gap-1.5 rounded-control px-2 text-label font-medium text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus">
                  <Identicon
                    name={effectiveAgent.name}
                    style={effectiveAgent.identiconStyle}
                    size="sm"
                  />
                  <span className="max-w-44 truncate">{effectiveAgent.name}</span>
                  <Icon icon={ChevronDownIcon} className="size-[0.8125rem] text-fg-faint" />
                </Menu.Trigger>
                <MenuPopup label="Agent workspace" align="start" className="min-w-56">
                  <MenuGroup label="Workspace">
                    {agents.map((agent) => {
                      const active = agent.id === effectiveAgent.id;
                      return (
                        <Menu.Item
                          key={agent.id}
                          onClick={() => selectWorkspaceAgent(agent)}
                          className={cn(MENU_ITEM_CLASS, active && "bg-selected text-fg")}
                        >
                          <Identicon name={agent.name} style={agent.identiconStyle} size="sm" />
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
              <span className="text-label text-fg-muted">No agent</span>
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

        <div className="flex flex-col px-6 pt-2 pb-5">
          <input
            ref={titleInputRef}
            type="text"
            autoFocus
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error !== null) setError(null);
            }}
            onKeyDown={handleComposerKeyDown}
            placeholder="Issue title"
            className="w-full bg-transparent font-display text-[1.25rem] leading-snug font-medium tracking-[-0.015em] text-fg outline-none placeholder:text-fg-faint"
          />
          <textarea
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="Add description…"
            className="mt-2.5 min-h-28 w-full resize-none bg-transparent text-body leading-[1.6] text-fg-secondary outline-none placeholder:text-fg-faint"
          />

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
                    aria-label={`Remove ${label}`}
                    onClick={() => setLabels((prev) => prev.filter((item) => item !== label))}
                    className="grid size-3.5 cursor-pointer place-items-center rounded-chip text-fg-muted hover:text-fg"
                  >
                    <Icon icon={XIcon} className="size-[0.6875rem]" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <IssueStatePicker value={state} onChange={setState} />
            <IssuePriorityPicker value={priority} onChange={setPriority} />
            <IssueAssigneePicker assignee={assignee} agents={agents} onChange={setAssignee} />
            <IssueDueDatePicker value={dueDate} onChange={setDueDate} />
            <IssueLabelsPicker labels={labels} onChange={setLabels} />
          </div>
        </div>

        <footer className="flex h-14 shrink-0 items-center gap-3.5 border-t border-dialog-line px-6">
          <div className="min-w-0 flex-1">
            {error ? (
              <DialogAlert message={error} />
            ) : (
              <span className="text-meta text-fg-faint">
                {IS_MAC ? "⌘↵ to create" : "Ctrl+Enter to create"}
              </span>
            )}
          </div>
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 select-none">
            <Switch checked={createMore} onCheckedChange={setCreateMore} aria-label="Create more" />
            <span className="text-label text-fg-muted">Create more</span>
          </label>
          <Button
            type="submit"
            variant="primary"
            size="dialog"
            disabled={submitting || agents.length === 0 || title.trim().length === 0}
          >
            {submitting ? "Creating…" : "Create issue"}
          </Button>
        </footer>
      </form>
    </DialogShell>
  );
}
