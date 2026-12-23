import type { ReactNode } from "react";
import { WorkerHoverCard } from "./WorkerHoverCard.tsx";
import { useWorkerLink } from "./workerLink.ts";
import { useWorkerSource, workerSourceName } from "./workerSummary.ts";

const MENTION_CLASS =
  "cursor-pointer rounded-[0.3125rem] bg-(--wash) box-decoration-clone px-1 py-px font-medium whitespace-nowrap text-fg no-underline outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash-strong) focus-visible:shadow-focus";

export function SubagentInlineLink({
  threadId,
  environmentId,
  label,
}: {
  readonly threadId: string;
  readonly environmentId?: string | undefined;
  readonly label?: ReactNode;
}) {
  const source = useWorkerSource(threadId);
  const link = useWorkerLink({
    threadId,
    environmentId,
    remote: (source.delegation ?? source.link)?.remote,
  });
  const trigger = (
    <a href={link.href} tabIndex={0} onClick={link.open} className={MENTION_CLASS}>
      {label ?? (link.foreign ? threadId : workerSourceName(source))}
    </a>
  );
  if (link.foreign) return trigger;

  return <WorkerHoverCard threadId={threadId} trigger={trigger} />;
}
