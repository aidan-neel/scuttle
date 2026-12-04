import { ContextMenu } from "@base-ui/react/context-menu";
import type { Agent, Thread } from "@scuttle/contracts";
import { motion } from "motion/react";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { ContextMenuItem, ContextMenuPopup, ContextMenuSeparator } from "@/components/ui/Menu.tsx";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";
import { spring } from "@/lib/motion.ts";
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
  "needs-input": { label: "Input needed", className: "bg-input" },
  error: { label: "Error", className: "bg-danger" },
  attention: { label: "Needs attention", className: "bg-input" },
} as const;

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
  readonly close: () => void;
  readonly closeOthers: (() => void) | null;
  readonly closeToRight: (() => void) | null;
}

export const tabClass = (active: boolean) =>
  cn(
    "desktop-no-drag relative flex h-8 items-center gap-2 rounded-row px-2.5 text-label",
    active ? "shrink-0" : "min-w-28 shrink",
  );

export function WorkspaceTabButton({
  label,
  active,
  menu,
  onSelect,
  onPrefetch,
  children,
}: {
  readonly label: string;
  readonly active: boolean;
  readonly menu: TabMenuActions;
  readonly onSelect: () => void;
  readonly onPrefetch: () => void;
  readonly children: ReactNode;
}) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <button
            type="button"
            role="tab"
            aria-selected={active}
            title={label}
            onClick={onSelect}
            onMouseEnter={onPrefetch}
            onFocus={onPrefetch}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              menu.close();
            }}
            className={cn(
              tabClass(active),
              "cursor-pointer outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              active ? "text-fg" : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
            )}
          />
        }
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenuPopup label={`${label} tab actions`}>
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

interface IndicatorRect {
  readonly x: number;
  readonly width: number;
  readonly top: number;
  readonly height: number;
}

export const ACTIVE_TAB_SELECTOR = '[role="tab"][aria-selected="true"]';

const sameRect = (a: IndicatorRect | null, b: IndicatorRect | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.x === b.x &&
    a.width === b.width &&
    a.top === b.top &&
    a.height === b.height);

export function ActiveTabIndicator({
  list,
  software,
}: {
  readonly list: HTMLDivElement | null;
  readonly software: boolean;
}) {
  const [rect, setRect] = useState<IndicatorRect | null>(null);

  useLayoutEffect(() => {
    if (list === null) return;
    const measure = () => {
      const tab = list.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
      const next =
        tab === null
          ? null
          : {
              x: tab.offsetLeft,
              width: tab.offsetWidth,
              top: tab.offsetTop,
              height: tab.offsetHeight,
            };
      setRect((prev) => (sameRect(prev, next) ? prev : next));
    };
    const resize = new ResizeObserver(measure);
    const observeTabs = () => {
      resize.disconnect();
      for (const tab of list.querySelectorAll('[role="tab"]')) resize.observe(tab);
      measure();
    };
    const mutation = new MutationObserver(observeTabs);
    mutation.observe(list, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-selected"],
    });
    observeTabs();
    return () => {
      mutation.disconnect();
      resize.disconnect();
    };
  }, [list]);

  if (rect === null) return null;
  return (
    <motion.span
      aria-hidden
      initial={false}
      animate={{ x: rect.x, width: rect.width }}
      transition={software ? { duration: 0 } : spring.snappy}
      style={{ top: rect.top, height: rect.height }}
      className="pointer-events-none absolute left-0 rounded-row bg-selected shadow-(--shadow-tab)"
    />
  );
}
