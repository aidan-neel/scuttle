import { ContextMenu } from "@base-ui/react/context-menu";
import { Chat as ChatIcon, Minimize as MinimizeIcon } from "@mynaui/icons-react";
import { type Agent, isLiveActive, type Thread } from "@scuttle/contracts";
import { type ReactNode, type Ref, useRef } from "react";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ContextMenuItem, ContextMenuPopup, ContextMenuSeparator } from "@/components/ui/Menu.tsx";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";
import { isLiveCompacting } from "@/lib/botMood.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";

type TabStatusCue =
  | { readonly kind: "working" }
  | { readonly kind: "needs-input" }
  | { readonly kind: "error" }
  | { readonly kind: "attention" }
  | { readonly kind: "idle" };

export const agentTabCue = (agent: Agent, status: AgentActivityStatus): TabStatusCue => {
  switch (status.kind) {
    case "working":
      return { kind: "working" };
    case "needs-input":
    case "error":
      return { kind: status.kind };
    case "idle":
      return agent.needsAttention ? { kind: "attention" } : { kind: "idle" };
  }
};

export const threadTabCue = (thread: Thread): TabStatusCue => {
  switch (thread.status.kind) {
    case "running":
      return { kind: "working" };
    case "needs-input":
    case "error":
    case "idle":
      return { kind: thread.status.kind };
  }
};

const CUE_DOT = {
  "needs-input": { label: "Input needed", className: "bg-attention" },
  error: { label: "Error", className: "bg-danger" },
  attention: { label: "Needs attention", className: "bg-attention" },
} as const;

export function TabLiveElapsed({
  threadId,
  active,
}: {
  readonly threadId: string;
  readonly active: boolean;
}) {
  const live = useThreadLive(threadId);
  if (!isLiveActive(live) || live.activity.kind === "blocked") return null;
  if (isLiveCompacting(live)) {
    return (
      <span
        data-tab-compacting=""
        title="Compacting context"
        className="inline-flex shrink-0 items-center gap-1 text-meta text-fg-secondary"
      >
        <Icon icon={MinimizeIcon} className="size-3 shrink-0" />
        <LiveElapsed
          since={live.activity.since}
          className="min-w-6 text-right text-meta text-fg-secondary"
        />
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1.25 text-meta text-fg-secondary">
      {active && (
        <span className="inline-flex items-center gap-1.25 border-l border-edge pl-2 font-medium text-input">
          <DotSpinner
            variant={live.activity.kind === "thinking" ? "thinking" : "working"}
            label="Working"
            className="size-3.5"
          />
          <span className="@max-[36rem]/header:sr-only">Working</span>
        </span>
      )}
      <LiveElapsed since={live.roundStartedAt} />
    </span>
  );
}

export function TabStatus({ cue }: { readonly cue: TabStatusCue }) {
  if (cue.kind === "idle" || cue.kind === "working") return null;
  const dot = CUE_DOT[cue.kind];
  return (
    <span
      role="img"
      aria-label={dot.label}
      title={dot.label}
      className={cn("size-1.5 shrink-0 rounded-full", dot.className)}
    />
  );
}

export interface TabMenuActions {
  readonly rename: (() => void) | null;
  readonly close: () => void;
  readonly closeOthers: (() => void) | null;
  readonly closeToRight: (() => void) | null;
}

// min() rejects max-content, so the 7rem floor goes only on tabs whose title alone runs past it;
// a shorter tab keeps its own width.
const FLOOR_TITLE_CHARS = 12;

const inactiveSizing = (label: string) =>
  label.length > FLOOR_TITLE_CHARS ? "min-w-28 shrink" : "shrink-0";

export const tabClass = (active: boolean, label: string) =>
  cn(
    "desktop-no-drag relative flex h-7 items-center rounded-row text-label tracking-[-0.014em] data-[fade-cut=whole]:pointer-events-none data-[fade-cut=whole]:opacity-0 [&[data-fade-cut=lead]>:first-child]:invisible",
    active
      ? "max-w-[max(6rem,calc(100cqw-17.5rem))] @max-[24rem]/header:max-w-[max(6rem,calc(100cqw-13.5rem))] shrink-0 gap-1.75 bg-selected px-2.25 font-[550]"
      : cn("gap-1.5 px-2 font-[450]", inactiveSizing(label)),
  );

export function WorkspaceTabButton({
  ref,
  label,
  tabKey,
  active,
  menu,
  onSelect,
  onPrefetch,
  children,
}: {
  readonly ref?: Ref<HTMLButtonElement>;
  readonly label: string;
  readonly tabKey: string;
  readonly active: boolean;
  readonly menu: TabMenuActions;
  readonly onSelect: () => void;
  readonly onPrefetch: () => void;
  readonly children: ReactNode;
}) {
  const middlePressed = useRef(false);

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <button
            ref={ref}
            type="button"
            tabIndex={0}
            role="tab"
            aria-selected={active}
            title={label}
            aria-label={label}
            data-tab-key={tabKey}
            onClick={(event) => {
              if (event.button === 0) onSelect();
            }}
            onMouseEnter={onPrefetch}
            onFocus={onPrefetch}
            onMouseDown={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              middlePressed.current = true;
            }}
            onMouseUp={(event) => {
              if (event.button !== 1 || !middlePressed.current) return;
              middlePressed.current = false;
              event.preventDefault();
              menu.close();
            }}
            onMouseLeave={() => {
              middlePressed.current = false;
            }}
            onAuxClick={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            className={cn(
              tabClass(active, label),
              "cursor-pointer outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              active ? "text-fg" : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
            )}
          />
        }
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenuPopup label={`${label} tab actions`}>
        {menu.rename !== null && (
          <>
            <ContextMenuItem onClick={menu.rename}>Rename thread</ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem onClick={menu.close}>Close tab</ContextMenuItem>
        {(menu.closeOthers !== null || menu.closeToRight !== null) && <ContextMenuSeparator />}
        {menu.closeOthers !== null && (
          <ContextMenuItem onClick={menu.closeOthers}>Close other tabs</ContextMenuItem>
        )}
        {menu.closeToRight !== null && (
          <ContextMenuItem onClick={menu.closeToRight}>Close tabs to the right</ContextMenuItem>
        )}
      </ContextMenuPopup>
    </ContextMenu.Root>
  );
}

export function ThreadTabLeading({
  thread,
  workerParent,
  active,
}: {
  readonly thread: Thread;
  readonly workerParent: Agent | undefined;
  readonly active: boolean;
}) {
  const icon = (
    <Icon
      icon={ChatIcon}
      className={cn("size-[0.9375rem] shrink-0", active ? "text-fg-secondary" : "text-fg-muted")}
    />
  );
  if (!workerParent) return icon;
  return (
    <span title={`${thread.title}\nSubagent of ${workerParent.name}`} className="shrink-0">
      {icon}
    </span>
  );
}

export const ACTIVE_TAB_SELECTOR = '[role="tab"][aria-selected="true"]';
export const TAB_SELECTION_ATTRIBUTES = ["aria-selected"];

export function ThreadTab({
  title,
  active,
  cue,
  menu,
  onSelect,
  onPrefetch,
  threadId,
  tabKey,
  children,
}: {
  readonly title: string;
  readonly threadId: string;
  readonly tabKey: string;
  readonly active: boolean;
  readonly cue: TabStatusCue;
  readonly menu: TabMenuActions;
  readonly onSelect: () => void;
  readonly onPrefetch: () => void;
  readonly children: ReactNode;
}) {
  return (
    <WorkspaceTabButton
      label={title}
      tabKey={tabKey}
      active={active}
      menu={menu}
      onSelect={onSelect}
      onPrefetch={onPrefetch}
    >
      {children}
      <span className="max-w-[11rem] truncate">{title}</span>
      <TabLiveElapsed threadId={threadId} active={active} />
      <TabStatus cue={cue} />
    </WorkspaceTabButton>
  );
}
