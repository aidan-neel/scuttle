import {
  DangerCircle as DangerCircleIcon,
  Monitor as MonitorIcon,
  GitBranch as GitBranchIcon,
  QuestionCircle as QuestionCircleIcon,
  Check as CheckIcon,
} from "@mynaui/icons-react";
import type { Thread, ThreadStatus } from "@scuttle/contracts";
import { memo } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";

const TITLE_TONE: Record<ThreadStatus["kind"], string> = {
  "needs-input": "font-medium text-fg",
  running: "text-fg",
  error: "text-danger/90",
  idle: "text-fg-secondary",
};

function StatusLabel({
  status,
  updatedAt,
}: {
  readonly status: ThreadStatus;
  readonly updatedAt: string;
}) {
  switch (status.kind) {
    case "needs-input":
      return (
        <span className="flex h-5 items-center gap-1 rounded-full bg-input/12 pr-2 pl-1.5 text-meta font-medium text-input">
          <Icon icon={QuestionCircleIcon} className="size-[0.8125rem]" />
          Needs input
        </span>
      );
    case "running":
      return (
        <span className="flex h-5 items-center gap-1.5 text-label text-fg-muted">
          <DotSpinner variant="working" label="Working" className="text-input" />
          Running
        </span>
      );
    case "error":
      return (
        <span className="flex h-5 items-center gap-1 text-label text-danger">
          <Icon icon={DangerCircleIcon} className="size-[0.9375rem]" />
          Error
        </span>
      );
    case "idle":
      return (
        <span className="flex h-5 items-center text-meta text-fg-muted tabular-nums">
          {formatRelativeAge(updatedAt)}
        </span>
      );
  }
}

interface ThreadRowProps {
  readonly thread: Thread;
  readonly selected: boolean;
  readonly onSelect: (threadId: Thread["id"]) => void;
  readonly onPrefetch?: (threadId: Thread["id"]) => void;
  readonly onSettle: (thread: Thread) => void;
}

export const ThreadRow = memo(function ThreadRow({
  thread,
  selected,
  onSelect,
  onPrefetch,
  onSettle,
}: ThreadRowProps) {
  const local = thread.runtime === "local";

  return (
    <div
      className={`group/row relative box-border flex h-14 flex-col justify-center gap-[0.3125rem] rounded-row px-2 transition-colors duration-100 ease-out ${
        selected ? "bg-fg/7" : "hover:bg-fg/4"
      }`}
    >
      <button
        type="button"
        aria-label={thread.title}
        aria-current={selected}
        onClick={() => onSelect(thread.id)}
        onMouseEnter={() => onPrefetch?.(thread.id)}
        onFocus={() => onPrefetch?.(thread.id)}
        className="absolute inset-0 rounded-row outline-none focus-visible:shadow-focus"
      />
      <span className="pointer-events-none relative flex h-5 items-center gap-2">
        <span className={`min-w-0 flex-1 truncate text-body ${TITLE_TONE[thread.status.kind]}`}>
          {thread.title}
        </span>
        <span className="shrink-0 transition-opacity duration-150 ease-out group-hover/row:opacity-0 group-has-[:focus-visible]/row:opacity-0">
          <StatusLabel status={thread.status} updatedAt={thread.updatedAt} />
        </span>
      </span>
      <span className="pointer-events-none relative flex h-4 items-center gap-1.5">
        <Identicon name={thread.projectName} size="sm" />
        <span className="min-w-0 flex-1 truncate text-label text-fg-muted">
          {thread.projectName}
        </span>
        <BrandLogo brand={thread.modelSelection.providerKind} className="size-[0.8125rem]" />
        <Icon
          icon={local ? MonitorIcon : GitBranchIcon}
          label={local ? "Runs locally" : "Runs in a worktree"}
          className="size-[0.9375rem] text-fg-muted"
        />
      </span>
      <Button
        variant="secondary"
        size="icon-sm"
        skullet-ignore=""
        aria-label={`Settle ${thread.title}`}
        onClick={() => onSettle(thread)}
        className="absolute top-2 right-2 z-10 scale-90 opacity-0 transition-[opacity,scale,background-color,box-shadow,--button-top,--button-bottom] duration-150 ease-out-quint group-hover/row:scale-100 group-hover/row:opacity-100 group-has-[:focus-visible]/row:scale-100 group-has-[:focus-visible]/row:opacity-100"
      >
        <Icon icon={CheckIcon} />
      </Button>
    </div>
  );
});
