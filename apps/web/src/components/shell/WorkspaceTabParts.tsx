import { ContextMenu } from "@base-ui/react/context-menu";
import { Menu } from "@base-ui/react/menu";
import {
  CheckCircle as CheckCircleIcon,
  GitMerge as GitMergeIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { Agent, AgentDelegation, Thread } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import {
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  MENU_ITEM_CLASS,
  MenuGroup,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";
import { spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";

export type TabStatusCue =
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

export function SubagentsMenu({
  agent,
  delegations,
  activePathname,
}: {
  readonly agent: Agent;
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly activePathname: string;
}) {
  const navigate = useNavigate();

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`${delegations.length} subagent${delegations.length === 1 ? "" : "s"}`}
        className="desktop-no-drag inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-row px-2 text-label font-medium text-fg-muted tabular-nums outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus data-popup-open:bg-(--wash) data-popup-open:text-fg"
      >
        <Icon icon={GitMergeIcon} className="size-[0.9375rem]" />
        <span>{delegations.length}</span>
      </Menu.Trigger>
      <MenuPopup label="Sessions and subagents" align="start" className="min-w-64 max-w-80">
        <MenuGroup label={`${agent.name} sessions`}>
          <Menu.Item
            onClick={() => void navigate({ to: "/agents/$agentId", params: { agentId: agent.id } })}
            className={cn(
              MENU_ITEM_CLASS,
              activePathname === `/agents/${agent.id}` && "bg-selected text-fg",
            )}
          >
            <Identicon name={agent.name} style={agent.identiconStyle} size="sm" />
            <span className="min-w-0 flex-1 truncate font-medium">Primary session</span>
          </Menu.Item>
        </MenuGroup>
        {delegations.length > 0 && (
          <>
            <MenuSeparator />
            <MenuGroup label={`Subagents (${delegations.length})`}>
              {delegations.slice(0, 12).map((delegation) => {
                const isActive = activePathname === `/threads/${delegation.childThreadId}`;
                const isRunning =
                  delegation.status === "running" || delegation.status === "waiting_parent";
                return (
                  <Menu.Item
                    key={delegation.id}
                    onClick={() =>
                      void navigate({
                        to: "/threads/$threadId",
                        params: { threadId: delegation.childThreadId },
                      })
                    }
                    className={cn(MENU_ITEM_CLASS, isActive && "bg-selected text-fg")}
                  >
                    {isRunning ? (
                      <DotSpinner
                        variant="working"
                        label="Running"
                        className="size-[0.8125rem] text-input"
                      />
                    ) : delegation.status === "completed" ? (
                      <Icon icon={CheckCircleIcon} className="size-[0.9375rem] text-success" />
                    ) : (
                      <Icon icon={QuestionCircleIcon} className="size-[0.9375rem] text-fg-muted" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{delegation.title}</span>
                    <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 py-0.5 text-[0.6875rem] text-fg-muted">
                      {delegation.role}
                    </span>
                  </Menu.Item>
                );
              })}
            </MenuGroup>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}

export interface TabMenuActions {
  readonly close: () => void;
  readonly closeOthers: (() => void) | null;
  readonly closeToRight: (() => void) | null;
}

export const TAB_CLASS =
  "desktop-no-drag relative flex h-8 shrink-0 items-center gap-2 rounded-row px-2.5 text-label";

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
              TAB_CLASS,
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

const ACTIVE_TAB_SELECTOR = '[role="tab"][aria-selected="true"]';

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
      className="pointer-events-none absolute left-0 rounded-row bg-selected shadow-[inset_0_0_0_1px_var(--color-edge)]"
    />
  );
}
