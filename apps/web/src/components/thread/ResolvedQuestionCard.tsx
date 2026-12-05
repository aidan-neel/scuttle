import type { PendingApproval } from "@scuttle/contracts";
import { cn } from "@/lib/utils";
import { formatResolvedSummary, type ResolvedQuestionItem } from "./questionModel.ts";

function AnswerRow({
  item,
  skipped,
}: {
  readonly item: ResolvedQuestionItem;
  readonly skipped: boolean;
}) {
  return (
    <div className="contents">
      <dt title={item.question} className="max-w-56 min-w-0 truncate text-label text-fg-muted">
        {item.header ?? item.question}
      </dt>
      <dd className="min-w-0 break-words text-fg">
        {item.answers.length === 0 && (
          <span className="text-fg-faint">{skipped ? "Skipped" : "No answer recorded"}</span>
        )}
        {item.answers.map((answer, index) => (
          <span key={answer.text} className={cn(answer.custom && "text-fg-secondary italic")}>
            {answer.text}
            {index < item.answers.length - 1 && ", "}
          </span>
        ))}
      </dd>
    </div>
  );
}

export function ResolvedQuestionCard({ approval }: { readonly approval: PendingApproval }) {
  const summary = formatResolvedSummary(approval);
  const skipped = summary.kind === "skipped";
  return (
    <section
      aria-label={skipped ? "Skipped question" : "Answered question"}
      data-question-receipt={summary.kind}
      className="my-3 ml-auto w-fit max-w-full rounded-canvas bg-bubble px-3.5 py-2.5 text-[0.90625rem] leading-[1.375rem]"
    >
      {summary.items.length === 0 ? (
        <p className="text-fg-muted">{skipped ? "Skipped" : "Answered"}</p>
      ) : (
        <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] items-baseline gap-x-6 gap-y-1.5">
          {summary.items.map((item) => (
            <AnswerRow key={item.id} item={item} skipped={skipped} />
          ))}
        </dl>
      )}
    </section>
  );
}
