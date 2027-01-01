import { Archive, Chat, CheckCircle, Pin } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { HostLabel } from "@/components/shell/ThreadRow.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/Menu.tsx";
import { threadDestination, threadLocation } from "@/lib/workspaceScope.ts";
import { cn } from "@/lib/utils";
import { CaptainListRow, NeedsYouDiamond, WorkingDots } from "../primitives/index.ts";
import { SETTLE_ROW, SettleButton } from "./SettleButton.tsx";
import { useSidebar } from "./sidebarContext.ts";
import { isPinnedRow, type RemoteItem, remoteKey } from "./sidebarModel.ts";
import { rowDensityClass } from "./ThreadRow.tsx";

function RemoteGlyph({ item }: { readonly item: RemoteItem }) {
  if (item.needsYou > 0) {
    return (
      <>
        <NeedsYouDiamond size={10} />
        <span className="sr-only">Needs you</span>
      </>
    );
  }
  if (item.working) return <WorkingDots label="Working" />;
  return <Icon icon={Chat} className="size-[0.9375rem] text-fg-faint" />;
}

/** An open thread on another machine or in the cloud. */
export function RemoteThreadRow({ item }: { readonly item: RemoteItem }) {
  const { activeThreadId, density, settleRemote } = useSidebar();
  const { row, unread } = item;
  const { id, title } = row.thread;
  const key = remoteKey(row);
  const offline = row.kind === "cloud" && row.hostState === "offline";

  return (
    <li className="group/row relative">
      <CaptainListRow
        density="sidebar"
        name={title}
        selected={id === activeThreadId}
        glyph={<RemoteGlyph item={item} />}
        {...(row.hostName === null
          ? {}
          : {
              meta: (
                <HostLabel name={row.hostName} offline={offline} maxWidthClass="max-w-[4.5rem]" />
              ),
            })}
        className={cn(
          rowDensityClass(density),
          SETTLE_ROW.row,
          unread && "font-medium text-fg",
          offline && "text-fg-muted",
        )}
        data-sidebar-target={`remote:${key}`}
        data-thread-row={key}
        render={
          <Link
            {...(row.kind === "live" ? threadDestination(row.thread) : threadLocation(id))}
            tabIndex={0}
            draggable={false}
          />
        }
      />
      <SettleButton title={title} onSettle={() => settleRemote(row)} />
    </li>
  );
}

export function RemoteMenuItems({ item }: { readonly item: RemoteItem }) {
  const { actions, settleRemote } = useSidebar();
  const { row } = item;
  const pinned = isPinnedRow(row);

  return (
    <>
      <ContextMenuItem onClick={() => void actions.changeRemote(row, pinned ? "unpin" : "pin")}>
        <Icon icon={Pin} />
        {pinned ? "Unpin" : "Pin"}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => settleRemote(row)}>
        <Icon icon={CheckCircle} />
        Settle
      </ContextMenuItem>
      <ContextMenuItem onClick={() => void actions.changeRemote(row, "archive")}>
        <Icon icon={Archive} />
        Archive
      </ContextMenuItem>
    </>
  );
}
