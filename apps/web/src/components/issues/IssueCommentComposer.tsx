import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentIssue, AgentIssueActivity } from "@scuttle/contracts";
import { useState } from "react";
import { COMPOSER_EDITOR_CONFIG } from "@/components/home/ComposerLexicalPlugins.tsx";
import { ComposerSurface } from "@/components/home/ComposerSurface.tsx";
import { isImageFile } from "@/components/home/composerEmbeds.ts";
import type { ScreenedFiles } from "@/components/home/useComposerFileIngest.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { buildCommentBody, commentNotifyTarget } from "./issueSheetModel.ts";

export const commentDraftKey = (issueId: string) => `issue-comment:${issueId}`;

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

export function IssueCommentComposer({
  issue,
  agents,
  filesRoot,
  onPosted,
}: IssueCommentComposerProps) {
  const { createIssueComment } = useWorkspaceActions();
  const [error, setError] = useState<{ readonly issueId: string; readonly text: string } | null>(
    null,
  );
  const targetId = commentNotifyTarget(issue);
  const target = agents.find((agent) => agent.id === targetId);
  const placeholder = target ? `Comment, ${target.name} gets notified` : "Comment";
  const visibleError = error?.issueId === issue.id ? error.text : null;

  return (
    <div className="shrink-0 px-3 pt-2 pb-3">
      {visibleError !== null && (
        <p role="alert" className="mb-1.5 px-1 text-meta text-danger">
          {visibleError}
        </p>
      )}
      <LexicalComposer initialConfig={COMPOSER_EDITOR_CONFIG}>
        <ComposerSurface
          id="issue-comment-input"
          draftKey={commentDraftKey(issue.id)}
          placeholder={placeholder}
          ariaLabel="Comment"
          sendLabel="Send comment"
          slash={null}
          compact
          history={false}
          filesRoot={filesRoot}
          screenFiles={screenCommentFiles}
          onSubmit={async ({ prompt, attachments }) => {
            const body = buildCommentBody(prompt, attachments);
            if (body.length === 0) return { kind: "failed" };
            setError(null);
            try {
              const activity = await createIssueComment(issue.agentId, issue.id, {
                body,
                actor: "user",
              });
              onPosted(activity);
              return { kind: "started" };
            } catch (err) {
              setError({
                issueId: issue.id,
                text: `${describeApiError(err, "Comment not sent.")} Your text is kept.`,
              });
              return { kind: "failed" };
            }
          }}
        />
      </LexicalComposer>
    </div>
  );
}
