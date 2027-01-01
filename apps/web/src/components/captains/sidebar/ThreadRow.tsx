import { Chat, Check, GitMerge, GitPullRequest } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";
import { threadDestination } from "@/lib/workspaceScope.ts";
import { cn } from "@/lib/utils";
import {
  CaptainListRow,
  NeedsYouDiamond,
  type PrChipState,
  WorkingDots,
} from "../primitives/index.ts";
import { CREW_DISC, crewLook } from "../stream/index.ts";
import { SETTLE_ROW, SettleButton } from "./SettleButton.tsx";
import { useSidebar } from "./sidebarContext.ts";
import type { CrewItem, ThreadItem } from "./sidebarModel.ts";
import { startThreadDrag } from "./threadDrag.ts";

const PR_GLYPHS: Record<PrChipState, { readonly label: string; readonly tone: string }> = {
  open: { label: "Open pull request", tone: "text-success" },
  merged: { label: "Merged pull request", tone: "text-merged" },
  draft: { label: "Draft pull request", tone: "text-fg-faint" },
  closed: { label: "Closed pull request", tone: "text-danger" },
};

function ThreadGlyph({ item, pr }: { readonly item: ThreadItem; readonly pr?: PrChipState }) {
  if (item.needsYou > 0) {
    return (
      <>
        <NeedsYouDiamond size={10} />
        <span className="sr-only">Needs you</span>
      </>
    );
  }
  if (item.working) return <WorkingDots label="Working" />;
  if (pr === undefined) return <Icon icon={Chat} className="size-[0.9375rem] text-fg-faint" />;

  const { label, tone } = PR_GLYPHS[pr];
  return (
    <Icon
      icon={pr === "merged" ? GitMerge : GitPullRequest}
      label={label}
      strokeWidth={2}
      className={cn("size-[0.9375rem]", tone)}
    />
  );
}

const SelectedGlyph = () => (
  <span className="grid size-4 place-items-center rounded-full bg-primary text-on-primary">
    <Icon icon={Check} label="Selected" strokeWidth={2.5} className="size-3" />
  </span>
);

/** Row height for the chosen density, shared by every kind of row. */
export const rowDensityClass = (density: "detailed" | "compact") =>
  density === "compact" ? "h-6" : "";

export function ThreadRow({
  item,
  nested = false,
  glyph,
}: {
  readonly item: ThreadItem;
  readonly nested?: boolean;
  readonly glyph?: ReactNode;
}) {
  const { activeThreadId, density, prStates, selection, settle } = useSidebar();
  const { thread } = item;
  const picked = selection.ids.has(thread.id);
  const pr = prStates[thread.id];
  const isCrew = glyph !== undefined;
  const canSettle = thread.settledAt === undefined;

  return (
    <li data-thread-id={thread.id} className="group/row relative">
      <CaptainListRow
        density="sidebar"
        name={thread.title}
        nested={nested}
        selected={thread.id === activeThreadId}
        glyph={
          picked ? (
            <SelectedGlyph />
          ) : (
            (glyph ?? <ThreadGlyph item={item} {...(pr === undefined ? {} : { pr })} />)
          )
        }
        signals={
          isCrew
            ? { needsYou: item.needsYou, working: item.working }
            : {
                brand: density === "compact" ? undefined : thread.modelSelection.providerKind,
              }
        }
        {...(canSettle ? { trailingClassName: SETTLE_ROW.trailing } : {})}
        className={cn(
          rowDensityClass(density),
          canSettle && SETTLE_ROW.row,
          item.unread && "font-medium text-fg",
          picked && "bg-(--wash-strong) text-fg hover:bg-(--wash-strong)",
        )}
        data-sidebar-target={`thread:${thread.id}`}
        data-thread-row={thread.id}
        draggable
        onDragStart={(event) => startThreadDrag(event, picked ? [...selection.ids] : [thread.id])}
        onClick={(event) => selection.onRowClick(event, thread.id)}
        render={<Link {...threadDestination(thread)} tabIndex={0} />}
      />
      {canSettle && <SettleButton title={thread.title} onSettle={() => settle(thread)} />}
    </li>
  );
}

export function CrewRow({ item }: { readonly item: CrewItem }) {
  const look = crewLook(item.place);
  return (
    <ThreadRow
      nested
      item={item}
      glyph={<WorkerMotifMark motif={look.motif} color={look.color} className={CREW_DISC} />}
    />
  );
}
