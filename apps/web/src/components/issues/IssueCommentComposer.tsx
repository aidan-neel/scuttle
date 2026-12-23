import { ArrowUp as ArrowUpIcon, Plus as PlusIcon, X as XIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentIssue, AgentIssueActivity, ThreadAttachment } from "@scuttle/contracts";
import { type KeyboardEvent, useRef, useState } from "react";
import { isImageFile } from "@/components/home/composerEmbeds.ts";
import {
  type ScreenedFiles,
  useComposerFileIngest,
} from "@/components/home/useComposerFileIngest.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { buildCommentBody, commentNotifyTarget } from "./issueSheetModel.ts";

const screenCommentFiles = (files: ReadonlyArray<File>): ScreenedFiles => {
  const accepted = files.filter(isImageFile);
  return {
    accepted,
    error: accepted.length < files.length ? "Comments can hold images, not other files." : null,
  };
};

interface IssueCommentComposerProps {
  readonly issue: AgentIssue;
  readonly agents: ReadonlyArray<Agent>;
  readonly filesRoot: string | undefined;
  readonly onPosted: (activity: AgentIssueActivity) => void;
}

export function IssueCommentComposer({ issue, agents, onPosted }: IssueCommentComposerProps) {
  const { createIssueComment } = useWorkspaceActions();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<ReadonlyArray<ThreadAttachment>>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ readonly issueId: string; readonly text: string } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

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

  const submit = async () => {
    const body = buildCommentBody(text, attachments);
    if (body.length === 0 || sending || uploading) return;
    setSending(true);
    setError(null);
    ingest.clearUploadError();
    try {
      const activity = await createIssueComment(issue.agentId, issue.id, {
        body,
        actor: "user",
      });
      setText("");
      setAttachments([]);
      onPosted(activity);
    } catch (err) {
      setError({
        issueId: issue.id,
        text: `${describeApiError(err, "Comment not sent.")} Your text is kept.`,
      });
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div className="shrink-0 px-6 pt-2 pb-5">
      <div className="mx-auto w-full max-w-[45rem]">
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
          <Tooltip content="Attach image">
            <button
              type="button"
              tabIndex={0}
              aria-label="Add image to comment"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-[0.625rem] text-fg-muted outline-none transition-colors hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus disabled:opacity-40"
            >
              <Icon icon={PlusIcon} className="size-[1.0625rem]" />
            </button>
          </Tooltip>
          <textarea
            ref={textareaRef}
            id="issue-comment-input"
            rows={1}
            aria-label="Comment"
            placeholder={placeholder}
            value={text}
            onChange={(event) => setText(event.target.value)}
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
