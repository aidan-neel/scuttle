import { ContextMenu } from "@base-ui/react/context-menu";
import { GitMerge as GitMergeIcon } from "@mynaui/icons-react";
import { type Agent, isLiveActive, type Thread } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import {
  type AnimationPlaybackControls,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import { type ReactNode, type Ref, useEffect, useLayoutEffect, useRef } from "react";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { ContextMenuItem, ContextMenuPopup, ContextMenuSeparator } from "@/components/ui/Menu.tsx";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { ThreadTitleInput, useRenameReturnFocus } from "./ThreadTitleInput.tsx";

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

export function TabLiveElapsed({
  threadId,
  active,
}: {
  readonly threadId: string;
  readonly active: boolean;
}) {
  const live = useThreadLive(threadId);
  if (active || !isLiveActive(live) || live.activity.kind === "blocked") return null;
  return (
    <LiveElapsed
      since={live.turnStartedAt}
      className="min-w-6 shrink-0 text-right text-meta text-fg-muted"
    />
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

export const tabClass = (active: boolean) =>
  cn(
    "desktop-no-drag relative flex h-8 items-center gap-2 rounded-row px-2.5 text-label",
    active ? "shrink-0" : "min-w-28 shrink",
  );

export function WorkspaceTabButton({
  ref,
  label,
  active,
  menu,
  onSelect,
  onPrefetch,
  children,
}: {
  readonly ref?: Ref<HTMLButtonElement>;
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
            ref={ref}
            type="button"
            tabIndex={0}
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
  if (workerParent === undefined) {
    return <Identicon name={thread.projectName} size="sm" className="size-[1.125rem]" />;
  }

  return (
    <span
      title={`${thread.title}\nSubagent of ${workerParent.name}`}
      className="flex shrink-0 items-center gap-1 text-fg-muted"
    >
      <BotIdenticon avatar={botAvatarFor(workerParent)} size="sm" className="size-[1.125rem]" />
      <Icon
        icon={GitMergeIcon}
        className={cn(
          "size-[0.8125rem]",
          !active && "in-data-overflow-end:hidden in-data-overflow-start:hidden",
        )}
      />
    </span>
  );
}

export function ThreadTab({
  title,
  active,
  renaming,
  cue,
  menu,
  onSelect,
  onPrefetch,
  onRename,
  threadId,
  children,
}: {
  readonly title: string;
  readonly threadId: string;
  readonly active: boolean;
  readonly renaming: boolean;
  readonly cue: TabStatusCue;
  readonly menu: TabMenuActions;
  readonly onSelect: () => void;
  readonly onPrefetch: () => void;
  readonly onRename: (title: string | null) => void;
  readonly children: ReactNode;
}) {
  const returnFocus = useRenameReturnFocus();

  if (renaming) {
    // Without role="tab" here the input stays a text field; a tab role flattens its children.
    return (
      <div
        data-tab-editor=""
        data-active={active ? "" : undefined}
        className={cn(tabClass(active), "text-fg")}
      >
        {children}
        <ThreadTitleInput
          title={title}
          onDone={(next, refocus) => {
            returnFocus.arm(refocus);
            onRename(next);
          }}
          className="-ml-1.5 h-6 w-[11rem] font-medium"
        />
      </div>
    );
  }

  return (
    <WorkspaceTabButton
      ref={returnFocus.target}
      label={title}
      active={active}
      menu={menu}
      onSelect={onSelect}
      onPrefetch={onPrefetch}
    >
      {children}
      <span className="max-w-[11rem] truncate font-medium">{title}</span>
      <TabLiveElapsed threadId={threadId} active={active} />
      <TabStatus cue={cue} />
    </WorkspaceTabButton>
  );
}

export interface IndicatorRect {
  readonly x: number;
  readonly width: number;
  readonly top: number;
  readonly height: number;
}

const TAB_SELECTOR = '[role="tab"], [data-tab-editor]';
export const ACTIVE_TAB_SELECTOR =
  '[role="tab"][aria-selected="true"], [data-tab-editor][data-active]';
export const TAB_SELECTION_ATTRIBUTES = ["aria-selected", "data-active"];

const SUBPIXEL_EPSILON = 0.05;

export const sameIndicatorRect = (a: IndicatorRect | null, b: IndicatorRect | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    Math.abs(a.x - b.x) < SUBPIXEL_EPSILON &&
    Math.abs(a.width - b.width) < SUBPIXEL_EPSILON &&
    Math.abs(a.top - b.top) < SUBPIXEL_EPSILON &&
    Math.abs(a.height - b.height) < SUBPIXEL_EPSILON);

export const measureTabRect = (
  list: Pick<
    HTMLElement,
    "getBoundingClientRect" | "clientLeft" | "clientTop" | "scrollLeft" | "scrollTop"
  >,
  tab: Pick<HTMLElement, "getBoundingClientRect">,
): IndicatorRect => {
  const listBox = list.getBoundingClientRect();
  const tabBox = tab.getBoundingClientRect();
  return {
    x: tabBox.left - listBox.left - list.clientLeft + list.scrollLeft,
    width: tabBox.width,
    top: tabBox.top - listBox.top - list.clientTop + list.scrollTop,
    height: tabBox.height,
  };
};

export function ActiveTabIndicator({
  list,
  activeKey,
  layoutKey,
  software,
}: {
  readonly list: HTMLDivElement | null;
  readonly activeKey: string | null;
  readonly layoutKey: unknown;
  readonly software: boolean;
}) {
  const reducedMotion = useReducedMotion() === true;
  const x = useMotionValue(0);
  const width = useMotionValue(0);
  const top = useMotionValue(0);
  const height = useMotionValue(0);
  const opacity = useMotionValue(0);

  const lastRectRef = useRef<IndicatorRect | null>(null);
  const lastKeyRef = useRef<string | null>(null);
  const animatingRef = useRef(false);
  const animRunRef = useRef(0);
  const controlsRef = useRef<Array<AnimationPlaybackControls>>([]);

  const stopAnimations = () => {
    animRunRef.current += 1;
    animatingRef.current = false;
    for (const control of controlsRef.current) control.stop();
    controlsRef.current = [];
  };

  const sync = (mode: "switch" | "layout") => {
    if (list === null) return;
    const tab = list.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
    if (tab === null) {
      stopAnimations();
      opacity.jump(0);
      lastRectRef.current = null;
      return;
    }

    const next = measureTabRect(list, tab);
    const prev = lastRectRef.current;
    const keyChanged = lastKeyRef.current !== null && lastKeyRef.current !== activeKey;
    lastKeyRef.current = activeKey;
    if (prev !== null && sameIndicatorRect(prev, next)) return;

    lastRectRef.current = next;
    top.jump(next.top);
    height.jump(next.height);
    opacity.jump(1);
    const shouldAnimate =
      !software &&
      !reducedMotion &&
      prev !== null &&
      ((mode === "switch" && keyChanged) || animatingRef.current);
    if (!shouldAnimate) {
      stopAnimations();
      x.jump(next.x);
      width.jump(next.width);
      return;
    }

    for (const control of controlsRef.current) control.stop();
    const runId = ++animRunRef.current;
    animatingRef.current = true;
    const xControl = animate(x, next.x, spring.snappy);
    const widthControl = animate(width, next.width, spring.snappy);
    controlsRef.current = [xControl, widthControl];
    void Promise.all([xControl.finished, widthControl.finished]).then(() => {
      if (animRunRef.current !== runId) return;
      animatingRef.current = false;
      controlsRef.current = [];
    });
  };

  const syncRef = useRef(sync);
  useLayoutEffect(() => {
    syncRef.current = sync;
  });

  useLayoutEffect(() => {
    sync("switch");
  }, [list, activeKey, layoutKey, software, reducedMotion]);

  useEffect(() => {
    if (list === null) return;
    const measureLayout = () => syncRef.current("layout");
    const resize = new ResizeObserver(measureLayout);
    const observeTabs = () => {
      resize.disconnect();
      for (const tab of list.querySelectorAll(TAB_SELECTOR)) resize.observe(tab);
      measureLayout();
    };
    const mutation = new MutationObserver(observeTabs);
    mutation.observe(list, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: TAB_SELECTION_ATTRIBUTES,
    });
    observeTabs();
    return () => {
      mutation.disconnect();
      resize.disconnect();
      stopAnimations();
    };
  }, [list]);

  return (
    <motion.span
      aria-hidden
      style={{ x, width, top, height, opacity }}
      className="pointer-events-none absolute left-0 rounded-row bg-selected shadow-(--shadow-tab)"
    />
  );
}
