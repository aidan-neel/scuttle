import { EditOne } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { newThreadShortcut } from "@/lib/globalShortcutList.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";

type SidebarEmptyStateProps = {
  readonly mark: ReactNode;
  readonly onAction: () => void;
} & ({ readonly title: string; readonly action: string } | { readonly children: ReactNode });

export function SidebarEmptyState(props: SidebarEmptyStateProps) {
  return (
    <button
      type="button"
      tabIndex={0}
      data-sidebar-empty=""
      onClick={props.onAction}
      className="group/empty mt-0.5 flex w-full cursor-pointer items-center gap-2.5 rounded-row border border-dashed border-line p-2 text-left outline-none transition-colors duration-100 ease-out hover:border-edge-strong hover:bg-fg/4 focus-visible:shadow-(--shadow-focus)"
    >
      <span
        aria-hidden
        className="grid size-8 shrink-0 place-items-center rounded-control bg-fg/5 text-fg-muted transition-colors duration-100 ease-out group-hover/empty:text-fg-secondary"
      >
        {props.mark}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        {"children" in props ? (
          props.children
        ) : (
          <>
            <span className="truncate text-body text-fg-secondary">{props.title}</span>
            <span className="truncate text-label text-fg-muted transition-colors duration-100 ease-out group-hover/empty:text-fg">
              {props.action}
            </span>
          </>
        )}
      </span>
    </button>
  );
}

export function EmptyThreads({ onNewThread }: { readonly onNewThread: () => void }) {
  const shortcut = newThreadShortcut({ isMac: IS_MAC, isDesktop: getDesktopBridge() !== null });
  return (
    <SidebarEmptyState mark={<Icon icon={EditOne} className="size-4" />} onAction={onNewThread}>
      <span className="flex flex-wrap items-center justify-between gap-x-1.5 text-button font-medium tracking-tight text-fg-secondary group-hover/empty:text-fg">
        New thread
        <kbd className="font-sans text-meta font-normal text-fg-muted">{shortcut}</kbd>
      </span>
      <span className="text-label text-balance text-fg-muted">
        Ask a quick question without an agent.
      </span>
    </SidebarEmptyState>
  );
}
