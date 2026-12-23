import { EditOne } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { newThreadShortcut } from "@/lib/globalShortcutList.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";

type SidebarEmptyStateProps = {
  readonly mark: ReactNode;
  readonly onAction: () => void;
} & ({ readonly action: string } | { readonly children: ReactNode });

export function SidebarEmptyState(props: SidebarEmptyStateProps) {
  return (
    <button
      type="button"
      tabIndex={0}
      data-sidebar-empty=""
      onClick={props.onAction}
      className="flex h-[1.875rem] w-full cursor-pointer items-center gap-2 rounded-row px-2 text-left text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus"
    >
      <span aria-hidden className="grid shrink-0 place-items-center">
        {props.mark}
      </span>
      {"children" in props ? (
        props.children
      ) : (
        <span className="min-w-0 flex-1 truncate">{props.action}</span>
      )}
    </button>
  );
}

export function EmptyThreads({ onNewThread }: { readonly onNewThread: () => void }) {
  const shortcut = newThreadShortcut({ isMac: IS_MAC, isDesktop: getDesktopBridge() !== null });
  return (
    <SidebarEmptyState
      mark={<Icon icon={EditOne} className="size-[0.9375rem]" />}
      onAction={onNewThread}
    >
      <span className="min-w-0 flex-1 truncate">New thread</span>
      <kbd className="shrink-0 font-sans text-meta font-normal text-fg-faint">{shortcut}</kbd>
    </SidebarEmptyState>
  );
}
