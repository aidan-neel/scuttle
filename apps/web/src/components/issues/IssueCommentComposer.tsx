import { Menu } from "@base-ui/react/menu";
import {
  ArrowUp as ArrowUpIcon,
  At as AtIcon,
  Image as ImageIcon,
  Plus as PlusIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentIssue, AgentIssueActivity, ThreadAttachment } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { isImageFile } from "@/components/home/composerEmbeds.ts";
import {
  type ScreenedFiles,
  useComposerFileIngest,
} from "@/components/home/useComposerFileIngest.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { commentDrafts } from "./issueDrafts.ts";
import { buildCommentBody, commentNotifyTarget } from "./issueSheetModel.ts";

const screenCommentFiles = (files: ReadonlyArray<File>): ScreenedFiles => {
  const accepted = files.filter(isImageFile);
  return {
    accepted,
    error: accepted.length < files.length ? "Comments can hold images, not other files." : null,
  };
};

interface MentionMatch {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

const findMentionAtCursor = (value: string, cursor: number): MentionMatch | null => {
  const before = value.slice(0, cursor);
  const match = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (match === null) return null;
  const query = match[1] ?? "";
  return { start: cursor - query.length - 1, end: cursor, query };
};

interface IssueCommentComposerProps {
  readonly issue: AgentIssue;
  readonly agents: ReadonlyArray<Agent>;
  readonly filesRoot: string | undefined;
  readonly onPosted: (activity: AgentIssueActivity) => void;
}

export function IssueCommentComposer({ issue, agents, onPosted }: IssueCommentComposerProps) {
  const { createIssueComment } = useWorkspaceActions();
  const [draftIssueId, setDraftIssueId] = useState(issue.id);
  const [text, setTextState] = useState(() => commentDrafts.get(issue.id) ?? "");
  const [cursor, setCursor] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [attachments, setAttachments] = useState<ReadonlyArray<ThreadAttachment>>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ readonly issueId: string; readonly text: string } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const currentIssueIdRef = useRef(issue.id);

  useEffect(() => {
    currentIssueIdRef.current = issue.id;
  }, [issue.id]);

  if (draftIssueId !== issue.id) {
    setDraftIssueId(issue.id);
    const saved = commentDrafts.get(issue.id) ?? "";
    setTextState(saved);
    setCursor(saved.length);
    setMentionIndex(0);
    setMentionDismissed(false);
    setAttachments([]);
  }

  const setText = (next: string) => {
    setTextState(next);
    commentDrafts.set(issue.id, next);
  };

  const ingest = useComposerFileIngest({
    screenFiles: screenCommentFiles,
    insertEmbeds: (embeds) => {
      ingest.revokeBlobUrls();
      const added = embeds.flatMap((embed) => (embed.kind === "image" ? [embed.attachment] : []));
      if (added.length > 0) setAttachments((prev) => [...prev, ...added]);
    },
  });

  const targetId = commentNotifyTarget(issue);
  const target = agents.find((agent) => agent.id === targetId);
  const placeholder = target ? `Reply to ${target.name}` : "Write a comment";
  const visibleError = (error?.issueId === issue.id ? error.text : null) ?? ingest.uploadError;
  const uploading = ingest.uploadingCount > 0;
  const canSend = (text.trim().length > 0 || attachments.length > 0) && !sending && !uploading;

  const mentionMatch = mentionDismissed ? null : findMentionAtCursor(text, cursor);
  const mentionCandidates =
    mentionMatch === null
      ? []
      : agents.filter((agent) =>
          agent.name.toLowerCase().includes(mentionMatch.query.toLowerCase()),
        );
  const mentionOpen = mentionMatch !== null && mentionCandidates.length > 0;
  const safeMentionIndex = mentionOpen ? mentionIndex % mentionCandidates.length : 0;

  const insertAgentMention = (agent: Agent) => {
    if (mentionMatch === null) return;
    const inserted = `@${agent.name} `;
    const nextText = text.slice(0, mentionMatch.start) + inserted + text.slice(mentionMatch.end);
    const nextCursor = mentionMatch.start + inserted.length;
    setText(nextText);
    setCursor(nextCursor);
    setMentionIndex(0);
    setMentionDismissed(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el === null) return;
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const triggerMention = () => {
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? text.length;
    const needsSpace = pos > 0 && !/\s/.test(text[pos - 1] ?? "");
    const inserted = needsSpace ? " @" : "@";
    const nextText = text.slice(0, pos) + inserted + text.slice(pos);
    const nextCursor = pos + inserted.length;
    setText(nextText);
    setCursor(nextCursor);
    setMentionIndex(0);
    setMentionDismissed(false);
    requestAnimationFrame(() => {
      const targetEl = textareaRef.current;
      if (targetEl === null) return;
      targetEl.focus();
      targetEl.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const submit = async () => {
    const body = buildCommentBody(text, attachments);
    if (body.length === 0 || sending || uploading) return;
    const submitIssueId = issue.id;
    const submitAgentId = issue.agentId;
    const submitText = text;
    const submitAttachments = attachments;
    setSending(true);
    setError(null);
    ingest.clearUploadError();
    commentDrafts.delete(submitIssueId);
    setTextState("");
    setCursor(0);
    setAttachments([]);
    try {
      const activity = await createIssueComment(submitAgentId, submitIssueId, {
        body,
        actor: "user",
      });
      if (currentIssueIdRef.current === submitIssueId) onPosted(activity);
    } catch (err) {
      if ((commentDrafts.get(submitIssueId) ?? "").length === 0) {
        commentDrafts.set(submitIssueId, submitText);
      }
      if (currentIssueIdRef.current === submitIssueId) {
        setTextState((current) => (current.length === 0 ? submitText : current));
        setAttachments((current) => (current.length === 0 ? submitAttachments : current));
        setError({
          issueId: submitIssueId,
          text: `${describeApiError(err, "Comment not sent.")} Your text is kept.`,
        });
      }
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex((prev) => (prev + 1) % mentionCandidates.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex((prev) => (prev - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.nativeEvent.isComposing) {
        const picked = mentionCandidates[safeMentionIndex];
        if (picked !== undefined) {
          event.preventDefault();
          insertAgentMention(picked);
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionDismissed(true);
        return;
      }
    }

    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div className="shrink-0 px-6 pt-2 pb-5">
      <div className="relative mx-auto w-full max-w-[45rem]">
        {mentionOpen && (
          <div
            role="listbox"
            aria-label="Mention an agent"
            className="absolute right-0 bottom-full left-0 z-30 mb-2 max-w-60 rounded-card bg-menu p-1 shadow-menu"
          >
            {mentionCandidates.map((agent, index) => {
              const active = index === safeMentionIndex;
              return (
                <button
                  key={agent.id}
                  type="button"
                  tabIndex={-1}
                  role="option"
                  aria-selected={active}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    insertAgentMention(agent);
                  }}
                  onMouseEnter={() => setMentionIndex(index)}
                  className={cn(
                    "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-control px-2 text-left text-label text-fg outline-none",
                    active && "bg-(--wash)",
                  )}
                >
                  <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {visibleError !== null && (
          <p role="alert" className="mb-1.5 px-1 text-meta text-danger">
            {visibleError}
          </p>
        )}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((att, index) => (
              <span
                key={att.id ?? `${att.name}-${index}`}
                className="inline-flex h-6 items-center gap-1 rounded-chip bg-raised pr-1 pl-2 text-meta text-fg-secondary"
              >
                <span className="max-w-36 truncate">{att.name}</span>
                <button
                  type="button"
                  tabIndex={0}
                  aria-label={`Remove ${att.name}`}
                  onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== index))}
                  className="grid size-4 cursor-pointer place-items-center rounded-chip text-fg-muted hover:text-fg focus-visible:shadow-focus"
                >
                  <Icon icon={XIcon} className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2 rounded-[1.125rem] bg-composer p-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void ingest.addFiles(files);
            }}
          />
          <Menu.Root modal={false}>
            <Tooltip content="Add to comment">
              <Menu.Trigger
                aria-label="Add to comment"
                disabled={uploading}
                className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-[0.625rem] text-fg-muted outline-none transition-colors hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus disabled:opacity-40"
              >
                <Icon icon={PlusIcon} className="size-[1.0625rem]" />
              </Menu.Trigger>
            </Tooltip>
            <MenuPopup align="start" side="top" label="Add to comment" className="w-48">
              <Menu.Item className={MENU_ITEM_CLASS} onClick={() => fileInputRef.current?.click()}>
                <Icon icon={ImageIcon} className="size-4 text-fg-muted" />
                <span>Image</span>
              </Menu.Item>
              {agents.length > 0 && (
                <Menu.Item
                  className={cn(MENU_ITEM_CLASS, "justify-between")}
                  onClick={triggerMention}
                >
                  <span className="flex items-center gap-2">
                    <Icon icon={AtIcon} className="size-4 text-fg-muted" />
                    <span>Mention an agent</span>
                  </span>
                  <span className="font-mono text-meta text-fg-muted">@</span>
                </Menu.Item>
              )}
            </MenuPopup>
          </Menu.Root>
          <textarea
            ref={textareaRef}
            id="issue-comment-input"
            data-composer-input=""
            rows={1}
            aria-label="Comment"
            placeholder={placeholder}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setCursor(event.target.selectionStart ?? event.target.value.length);
              setMentionIndex(0);
              setMentionDismissed(false);
            }}
            onClick={(event) => setCursor(event.currentTarget.selectionStart ?? text.length)}
            onKeyUp={(event) => setCursor(event.currentTarget.selectionStart ?? text.length)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (files.length === 0) return;
              event.preventDefault();
              void ingest.addFiles(files);
            }}
            className="max-h-36 min-h-8 min-w-0 flex-1 resize-none bg-transparent py-1 text-[0.9375rem] leading-6 text-fg outline-none [field-sizing:content] placeholder:text-fg-faint"
          />
          <Tooltip content="Send comment">
            <button
              type="button"
              tabIndex={0}
              aria-label="Send comment"
              disabled={!canSend}
              onClick={() => void submit()}
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-full outline-none transition-colors focus-visible:shadow-focus",
                canSend
                  ? "cursor-pointer bg-primary text-on-primary hover:opacity-90"
                  : "cursor-default bg-fg/8 text-fg-faint",
              )}
            >
              <Icon icon={ArrowUpIcon} className="size-[1.0625rem]" />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
