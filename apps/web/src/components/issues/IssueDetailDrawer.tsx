import {
  Maximize as MaximizeIcon,
  MinimizeOne as MinimizeOneIcon,
  X as XIcon,
  TrashTwo as TrashTwoIcon,
  Send as SendIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentIssue, UpdateIssueInput } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { type SyntheticEvent, useEffect, useState } from "react";
import {
  type ImageAttachment,
  ImageAttachmentLightbox,
  ImageAttachmentList,
  isImageAttachment,
} from "@/components/thread/ImageAttachments.tsx";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { easeOut } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { IssueActivityFeed } from "./IssueActivityFeed.tsx";
import { formatRelativeIssueTime, ISSUE_STATE_META } from "./issueMeta.ts";
import { IssuePropertyBar } from "./IssuePropertyBar.tsx";

// Hover cards are portaled, so their events bubble here without being DOM descendants.
const isFromLink = ({ target, currentTarget }: SyntheticEvent) =>
  !(target instanceof Element) ||
  !currentTarget.contains(target) ||
  target.closest("a, button") !== null;

interface IssueDetailDrawerProps {
  readonly issue: AgentIssue;
  readonly agents: ReadonlyArray<Agent>;
  readonly allIssues: ReadonlyArray<AgentIssue>;
  readonly onClose: () => void;
  readonly onSelectIssue: (issue: AgentIssue) => void;
}

export function IssueDetailDrawer({
  issue,
  agents,
  allIssues,
  onClose,
  onSelectIssue,
}: IssueDetailDrawerProps) {
  const navigate = useNavigate();
  const { updateIssue, deleteIssue, loadIssueActivities, createIssueComment, assignIssue } =
    useWorkspaceActions();
  const activities = useWorkspaceSelector((s) => s.issueActivities[issue.id]);

  const [expanded, setExpanded] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(issue.title);
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState(issue.description);
  const [commentBody, setCommentBody] = useState("");
  const [sendingComment, setSendingComment] = useState(false);
  const [runningAgent, setRunningAgent] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [preview, setPreview] = useState<{
    readonly attachment: ImageAttachment;
    readonly src: string | undefined;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTitleDraft(issue.title);
    setDescDraft(issue.description);
    setEditingTitle(false);
    setEditingDesc(false);
    setPreviewOpen(false);
    setError(null);
  }, [issue.id]);

  useEffect(() => {
    let active = true;
    void loadIssueActivities(issue.agentId, issue.id).catch((err: unknown) => {
      if (active) setError(describeApiError(err, "Failed to load activity."));
    });
    return () => {
      active = false;
    };
  }, [issue.agentId, issue.id]);

  const agent = agents.find((a) => a.id === issue.agentId);
  const images = (issue.attachments ?? []).filter(isImageAttachment);
  const stateMeta = ISSUE_STATE_META[issue.state];

  const handlePatch = (patch: UpdateIssueInput) => {
    setError(null);
    void updateIssue(issue.agentId, issue.id, patch).catch((err: unknown) => {
      setError(describeApiError(err, "Failed to update issue."));
    });
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed.length === 0 || trimmed === issue.title) {
      setTitleDraft(issue.title);
      return;
    }
    handlePatch({ title: trimmed, actor: "user" });
  };

  const commitDesc = () => {
    setEditingDesc(false);
    if (descDraft === issue.description) return;
    handlePatch({ description: descDraft, actor: "user" });
  };

  const handleSendComment = async () => {
    const trimmed = commentBody.trim();
    if (trimmed.length === 0 || sendingComment) return;
    setSendingComment(true);
    setError(null);
    try {
      await createIssueComment(issue.agentId, issue.id, { body: trimmed, actor: "user" });
      setCommentBody("");
    } catch (err) {
      setError(describeApiError(err, "Failed to post comment."));
    } finally {
      setSendingComment(false);
    }
  };

  const handleRunWithAgent = async () => {
    if (runningAgent) return;
    setRunningAgent(true);
    setError(null);
    try {
      const targetAgentId =
        issue.assignee.kind === "agent" ? issue.assignee.agentId : issue.agentId;
      await assignIssue(targetAgentId, issue.id, { mode: "agent" });
      void navigate({ to: "/agents/$agentId", params: { agentId: targetAgentId } });
    } catch (err) {
      setError(describeApiError(err, "Failed to start agent on issue."));
    } finally {
      setRunningAgent(false);
    }
  };

  return (
    <>
      <motion.aside
        initial={{ opacity: 0, x: 24 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 24 }}
        transition={{ duration: 0.16, ease: easeOut }}
        className={cn(
          "relative z-20 flex h-full shrink-0 flex-col border-l border-line bg-canvas shadow-dialog",
          expanded ? "w-[min(54rem,calc(100vw-16rem))]" : "w-[min(36rem,calc(100vw-4rem))]",
        )}
      >
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2.5 pl-4">
          <Icon
            icon={stateMeta.icon}
            className={cn("size-[1.0625rem] shrink-0", stateMeta.iconClass)}
          />
          <span className="shrink-0 font-mono text-label font-medium text-fg-muted">
            {issue.key}
          </span>
          <span className="min-w-0 flex-1 truncate text-label font-medium text-fg">
            {issue.title}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={expanded ? "Restore drawer width" : "Expand drawer"}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <Icon icon={expanded ? MinimizeOneIcon : MaximizeIcon} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Delete issue"
            onClick={() => setConfirmDelete(true)}
            className="hover:text-danger"
          >
            <Icon icon={TrashTwoIcon} />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Close detail" onClick={onClose}>
            <Icon icon={XIcon} />
          </Button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {error && (
            <div className="mb-4 rounded-control border border-danger/30 bg-danger/10 px-3 py-1.5 text-label text-danger">
              {error}
            </div>
          )}

          {editingTitle ? (
            <input
              type="text"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitTitle();
                if (e.key === "Escape") {
                  setTitleDraft(issue.title);
                  setEditingTitle(false);
                }
              }}
              className="w-full rounded-control bg-panel px-2 py-1 text-[1.25rem] leading-snug font-semibold tracking-tight text-fg shadow-raised outline-none focus-visible:shadow-focus"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              className="block w-full cursor-text text-left text-[1.25rem] leading-snug font-semibold tracking-tight text-fg outline-none hover:text-white"
            >
              {issue.title}
            </button>
          )}

          <div className="mt-1.5 mb-4 flex items-center gap-2 text-meta text-fg-muted">
            <span className="font-mono">{issue.key}</span>
            <span>·</span>
            <span>{formatRelativeIssueTime(issue.createdAt)}</span>
            <span>·</span>
            <span>Created by {issue.createdBy === "agent" ? (agent?.name ?? "agent") : "you"}</span>
          </div>

          <IssuePropertyBar
            issue={issue}
            agent={agent}
            agents={agents}
            allIssues={allIssues}
            running={runningAgent}
            onPatch={handlePatch}
            onRunWithAgent={() => void handleRunWithAgent()}
            onOpenAgent={(agentId) =>
              void navigate({ to: "/agents/$agentId", params: { agentId } })
            }
            onOpenThread={(threadId) =>
              void navigate({ to: "/threads/$threadId", params: { threadId } })
            }
            onSelectRelated={onSelectIssue}
          />

          <div className="mt-5 border-t border-line pt-4">
            {editingDesc ? (
              <div className="space-y-2">
                <textarea
                  rows={7}
                  autoFocus
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder="Write a description (Markdown supported)…"
                  className="w-full resize-y rounded-control bg-panel px-3 py-2 text-label leading-[1.55] text-fg shadow-raised outline-none focus-visible:shadow-focus"
                />
                <div className="flex justify-end gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDescDraft(issue.description);
                      setEditingDesc(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" onClick={commitDesc}>
                    Save
                  </Button>
                </div>
              </div>
            ) : issue.description.trim().length > 0 ? (
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  if (!isFromLink(e)) setEditingDesc(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isFromLink(e)) setEditingDesc(true);
                }}
                title="Click to edit description"
                className="group/desc relative cursor-text rounded-card p-1 -mx-1 transition-colors hover:bg-fg/[0.02]"
              >
                <MarkdownView content={issue.description} />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingDesc(true)}
                className="w-full cursor-text rounded-control border border-dashed border-edge px-3 py-3 text-left text-label text-fg-faint transition-colors hover:border-edge-strong hover:text-fg-muted"
              >
                Add a description…
              </button>
            )}
            {images.length > 0 && (
              <ImageAttachmentList
                attachments={images}
                className="mt-3"
                onPreview={(attachment, src) => {
                  setPreview({ attachment, src });
                  setPreviewOpen(true);
                }}
              />
            )}
          </div>

          <IssueActivityFeed activities={activities} agents={agents} issueAgent={agent} />
        </div>

        <div className="shrink-0 border-t border-line p-4">
          <div className="rounded-composer bg-panel p-2.5 shadow-composer focus-within:shadow-composer-focus">
            <textarea
              rows={2}
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSendComment();
                }
              }}
              placeholder={
                issue.assignee.kind === "agent"
                  ? "Leave a comment (notifies assigned agent)…"
                  : "Leave a comment…"
              }
              className="w-full resize-none bg-transparent text-label leading-[1.45] text-fg outline-none placeholder:text-fg-faint"
            />
            <div className="mt-1.5 flex items-center justify-between">
              <span className="text-[0.6875rem] text-fg-faint">Ctrl+Enter to send</span>
              <Button
                variant="primary"
                size="icon"
                aria-label="Send comment"
                disabled={sendingComment || commentBody.trim().length === 0}
                onClick={() => void handleSendComment()}
              >
                <Icon icon={SendIcon} />
              </Button>
            </div>
          </div>
        </div>
      </motion.aside>

      <ImageAttachmentLightbox
        open={previewOpen}
        attachment={preview?.attachment ?? null}
        src={preview?.src}
        onClose={() => setPreviewOpen(false)}
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${issue.key}?`}
        description="This removes the issue and its activity history from Scuttle."
        confirmLabel="Delete issue"
        onConfirm={async () => {
          await deleteIssue(issue.agentId, issue.id);
          onClose();
        }}
      />
    </>
  );
}
