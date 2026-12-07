import type { PrCommentItem } from "@scuttle/contracts";
import { formatAgo } from "@/components/settings/schedulesModel.ts";
import { PullSection } from "./PullSection.tsx";

const VISIBLE_COMMENTS = 5;

const commentWhere = (comment: PrCommentItem) => {
  if (comment.path === undefined) return null;
  return comment.line === undefined ? comment.path : `${comment.path}:${comment.line}`;
};

const commentSummary = (count: number) => {
  if (count > VISIBLE_COMMENTS) return `Latest ${VISIBLE_COMMENTS} of ${count}`;
  return count === 1 ? "1 comment" : `${count} comments`;
};

function PullComment({ comment }: { readonly comment: PrCommentItem }) {
  const where = commentWhere(comment);

  return (
    <li className="flex flex-col gap-1.5 px-4 py-3.5">
      <p className="flex min-w-0 items-baseline gap-2 text-meta text-fg-muted">
        <span className="shrink-0 text-label font-medium text-fg">{comment.author}</span>
        <span className="shrink-0">{formatAgo(comment.createdAt, Date.now())}</span>
        {where !== null && <span className="min-w-0 truncate font-mono">{where}</span>}
      </p>
      <p className="line-clamp-5 text-body whitespace-pre-line text-fg-secondary wrap-anywhere">
        {comment.body}
      </p>
    </li>
  );
}

export function PullCommentsSection({
  comments,
}: {
  readonly comments: ReadonlyArray<PrCommentItem>;
}) {
  if (comments.length === 0) return null;

  return (
    <PullSection
      id="pull-comments-heading"
      title="Conversation"
      summary={commentSummary(comments.length)}
    >
      <ul className="divide-y divide-line rounded-card border border-edge">
        {comments.slice(0, VISIBLE_COMMENTS).map((comment) => (
          <PullComment key={comment.id} comment={comment} />
        ))}
      </ul>
    </PullSection>
  );
}
