import { Link } from "@tanstack/react-router";
import type { ReactNode, Ref } from "react";
import { threadDestination, threadLocation } from "@/lib/workspaceScope.ts";
import { cn } from "@/lib/utils";
import { CaptainListRow, ROW_LIST, SectionHeader } from "../primitives/index.ts";
import { CaptainFace } from "../stream/index.ts";
import { useSidebar } from "./sidebarContext.ts";
import type { CaptainItem } from "./sidebarModel.ts";
import { useThreadDrop } from "./threadDrag.ts";

export function CaptainSection({
  captains,
  onNewCaptain,
  newCaptainRef,
  children,
}: {
  readonly captains: ReadonlyArray<CaptainItem>;
  readonly onNewCaptain?: (() => void) | undefined;
  readonly newCaptainRef?: Ref<HTMLButtonElement>;
  readonly children?: ReactNode;
}) {
  if (captains.length === 0 && onNewCaptain === undefined && children === undefined) return null;

  return (
    <section aria-label="Captains" className="mt-2.5 first:mt-0">
      <SectionHeader
        title="Captains"
        {...(onNewCaptain === undefined
          ? {}
          : {
              action: { label: "New Captain", onClick: onNewCaptain, buttonRef: newCaptainRef },
            })}
      />
      <div className={ROW_LIST}>
        <ul className={ROW_LIST}>
          {captains.map((captain) => (
            <CaptainRow key={captain.threadId} captain={captain} />
          ))}
        </ul>
        {children}
      </div>
    </section>
  );
}

export function CaptainRow({
  captain,
  children,
}: {
  readonly captain: CaptainItem;
  readonly children?: ReactNode;
}) {
  const { activeThreadId, density, actions, selection } = useSidebar();
  const { threadId, thread, crew } = captain;

  const { over, dropProps } = useThreadDrop((dropped) => {
    const members = dropped.filter(
      (id) => id !== threadId && !crew.some((member) => member.thread.id === id),
    );
    if (members.length === 0) return;
    void actions
      .changeThreads(members, { action: "captain", captainThreadId: threadId })
      .then((done) => done && selection.clear());
  });

  return (
    <li {...dropProps} className={cn(over && "bg-(--wash-strong) text-fg")}>
      {children ?? (
        <CaptainListRow
          density="sidebar"
          name={captain.name}
          selected={threadId === activeThreadId}
          glyph={<CaptainFace avatar={captain.avatar} size="sidebar" />}
          signals={{ needsYou: captain.needsYou, working: captain.working }}
          className={density === "compact" ? "h-11" : "h-[3.25rem]"}
          activity={
            captain.needsYou
              ? "Waiting for input"
              : (captain.status ?? (captain.working ? (captain.activity ?? "Working") : "Idle"))
          }
          data-sidebar-target={`captain:${threadId}`}
          render={
            <Link
              {...(thread === undefined ? threadLocation(threadId) : threadDestination(thread))}
              tabIndex={0}
              draggable={false}
            />
          }
        />
      )}
    </li>
  );
}
