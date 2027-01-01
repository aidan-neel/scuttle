import {
  CheckCircle as DoneIcon,
  GitBranch as BranchIcon,
  MinusCircle as CanceledIcon,
  XCircle as FailedIcon,
} from "@mynaui/icons-react";
import type { SubagentRun } from "@scuttle/contracts";
import type { KeyboardEvent } from "react";
import { WorkingDots } from "@/components/captains/primitives";
import { PROVIDER_META } from "@/components/settings/usage/usageFormat.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { moveRovingFocus } from "@/lib/rovingFocus.ts";
import { cn } from "@/lib/utils";
import { PaneEmpty, PaneFailed, type PaneLoad, PaneLoading } from "./PaneNotice.tsx";
import {
  type SubagentItem,
  type SubagentRow,
  subagentRows,
  type TreeGuide,
} from "./subagentRows.ts";

const GUIDE_PATHS: Record<Exclude<TreeGuide, "blank">, string> = {
  through: "M24 0V54",
  branch: "M24 0V54M24 18a8 8 0 0 0 8 8H37",
  last: "M24 0V18a8 8 0 0 0 8 8H37",
};

const SETTLED: Record<
  Exclude<SubagentRun["status"], "running">,
  { readonly icon: UiIcon; readonly label: string; readonly tone: string }
> = {
  completed: { icon: DoneIcon, label: "Done", tone: "text-success" },
  failed: { icon: FailedIcon, label: "Failed", tone: "text-danger" },
  canceled: { icon: CanceledIcon, label: "Canceled", tone: "text-fg-faint" },
};

function Guide({ guide }: { readonly guide: TreeGuide }) {
  return (
    <svg
      aria-hidden
      data-guide={guide}
      viewBox="0 0 40 52"
      fill="none"
      className="h-13 w-10 shrink-0 overflow-visible text-fg-faint"
    >
      {guide !== "blank" && (
        <path
          d={GUIDE_PATHS[guide]}
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="0.1 4"
        />
      )}
    </svg>
  );
}

function RunStatus({ status }: { readonly status: SubagentRun["status"] }) {
  if (status === "running") return <WorkingDots label="Working" />;
  const look = SETTLED[status];
  return (
    <Icon
      icon={look.icon}
      label={look.label}
      strokeWidth={2}
      className={cn("size-[0.9375rem] shrink-0", look.tone)}
    />
  );
}

const elapsed = (run: SubagentRun, nowMs: number): string => {
  const end = run.completedAt === null ? nowMs : Date.parse(run.completedAt);
  const age = formatRelativeAge(run.createdAt, end);
  return age === "now" ? "<1m" : age;
};

function SubagentTreeRow({
  row,
  selected,
  focusable,
  nowMs,
  onSelect,
}: {
  readonly row: SubagentRow;
  readonly selected: boolean;
  readonly focusable: boolean;
  readonly nowMs: number;
  readonly onSelect: (run: SubagentRun) => void;
}) {
  const { run, provider } = row.item;
  return (
    <div role="none" className="flex h-13 items-center">
      {row.guides.map((guide, index) => (
        <Guide key={index} guide={guide} />
      ))}
      <button
        type="button"
        role="treeitem"
        data-roving-item
        data-level={row.level}
        aria-level={row.level}
        aria-posinset={row.position}
        aria-setsize={row.setSize}
        aria-selected={selected}
        tabIndex={focusable ? 0 : -1}
        onClick={() => onSelect(run)}
        className={cn(
          "flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-option px-2.5 text-left outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
          selected ? "bg-selected" : "hover:bg-(--wash)",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-control",
            selected ? "bg-(--wash-strong)" : "bg-(--wash)",
          )}
        >
          {provider === null ? (
            <Icon icon={BranchIcon} className="size-4 text-fg-muted" />
          ) : (
            <BrandLogo brand={provider} className="size-4" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col text-button">
          <span className="flex min-w-0 gap-[0.4375rem]">
            <span className="shrink-0 font-semibold text-fg tabular-nums">
              Subagent {run.dottedPath}
            </span>
            {provider !== null && (
              <span className="truncate text-fg-faint">{PROVIDER_META[provider].label}</span>
            )}
          </span>
          <span title={run.title} className="truncate text-fg-muted">
            {run.title}
          </span>
        </span>
        <span className="shrink-0 text-meta text-fg-faint tabular-nums">{elapsed(run, nowMs)}</span>
        <RunStatus status={run.status} />
      </button>
    </div>
  );
}

const stepLevel = (event: KeyboardEvent<HTMLElement>) => {
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const at = rows.findIndex((row) => row === event.target);
  const level = Number(rows[at]?.dataset.level);
  if (at < 0) return;
  const target =
    event.key === "ArrowRight"
      ? rows.slice(at + 1, at + 2).find((row) => Number(row.dataset.level) > level)
      : rows.slice(0, at).findLast((row) => Number(row.dataset.level) < level);
  event.preventDefault();
  target?.focus();
};

export interface SubagentTreePaneProps {
  readonly subagents: PaneLoad<ReadonlyArray<SubagentItem>>;
  readonly selectedId: string | null;
  readonly onSelect: (run: SubagentRun) => void;
  readonly className?: string;
}

export function SubagentTreePane({
  subagents,
  selectedId,
  onSelect,
  className,
}: SubagentTreePaneProps) {
  const nowMs = useMinuteNow();
  if (subagents.kind === "loading") return <PaneLoading />;
  if (subagents.kind === "failed") return <PaneFailed onRetry={subagents.onRetry} />;

  const rows = subagentRows(subagents.value);
  if (rows.length === 0) return <PaneEmpty label="No subagents" />;
  const tabStop = rows.some(({ item }) => item.run.id === selectedId)
    ? selectedId
    : rows[0]?.item.run.id;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") stepLevel(event);
    else moveRovingFocus(event);
  };

  return (
    <div
      role="tree"
      aria-label="Subagents"
      onKeyDown={onKeyDown}
      className={cn(
        "scrollbar-none flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pt-1 pb-3 [&>*]:shrink-0",
        className,
      )}
    >
      {rows.map((row) => (
        <SubagentTreeRow
          key={row.item.run.id}
          row={row}
          selected={row.item.run.id === selectedId}
          focusable={row.item.run.id === tabStop}
          nowMs={nowMs}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}
