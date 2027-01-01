import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";
import { CaptainTabStrip } from "./CaptainTabStrip.tsx";
import { NewTabHub, type NewTabHubProps } from "./NewTabHub.tsx";
import { PaneEmpty } from "./PaneNotice.tsx";
import { type SideChatProps, SideChatView } from "./SideChatPane.tsx";
import { SubagentTreePane, type SubagentTreePaneProps } from "./SubagentTreePane.tsx";
import { tabLabel } from "./tabLook.tsx";
import {
  activeTab,
  type CaptainPane,
  type CaptainPaneId,
  type CaptainTab,
  type CaptainTabKind,
  type CaptainTabOf,
  type CaptainTabsController,
  tabId,
} from "./tabModel.ts";

type BuiltInKind = "new-tab" | "subagents" | "side-chat";

/** One render function for each tab another part of the app fills. */
export type CaptainTabSlots = {
  readonly [Kind in Exclude<CaptainTabKind, BuiltInKind>]?: (tab: CaptainTabOf<Kind>) => ReactNode;
};

export interface CaptainRightPaneProps {
  readonly tabs: CaptainTabsController;
  readonly hub: Omit<NewTabHubProps, "onOpen" | "className">;
  readonly subagents: Omit<SubagentTreePaneProps, "selectedId" | "className">;
  readonly sideChat: (tab: CaptainTabOf<"side-chat">) => SideChatProps;
  readonly slots: CaptainTabSlots;
  readonly onTogglePanel: () => void;
  readonly className?: string;
}

const TOP_HEIGHTS: Partial<Record<CaptainTabKind, string>> = {
  subagents: "h-[20.625rem]",
  goals: "h-[33.25rem]",
};

const renderSlot = (tab: Exclude<CaptainTab, { kind: BuiltInKind }>, slots: CaptainTabSlots) => {
  switch (tab.kind) {
    case "needs-you":
      return slots["needs-you"]?.(tab);
    case "preview":
      return slots.preview?.(tab);
    case "design":
      return slots.design?.(tab);
    case "terminal":
      return slots.terminal?.(tab);
    case "files":
      return slots.files?.(tab);
    case "diff":
      return slots.diff?.(tab);
    case "pr":
      return slots.pr?.(tab);
    case "goals":
      return slots.goals?.(tab);
    case "limits":
      return slots.limits?.(tab);
    case "pages":
      return slots.pages?.(tab);
    case "services":
      return slots.services?.(tab);
  }
};

function PaneContent({
  tab,
  paneId,
  tabs,
  hub,
  subagents,
  sideChat,
  slots,
}: Omit<CaptainRightPaneProps, "onTogglePanel" | "className"> & {
  readonly tab: CaptainTab;
  readonly paneId: CaptainPaneId;
}) {
  switch (tab.kind) {
    case "new-tab":
      return (
        <NewTabHub
          {...hub}
          onOpen={(next) =>
            tabs.dispatch({ type: "replace", pane: paneId, id: tabId(tab), tab: next })
          }
        />
      );
    case "subagents":
      return (
        <SubagentTreePane
          {...subagents}
          selectedId={tab.runId}
          onSelect={(run) => {
            tabs.dispatch({ type: "open", tab: { kind: "subagents", runId: run.id } });
            subagents.onSelect(run);
          }}
        />
      );
    case "side-chat":
      return <SideChatView {...sideChat(tab)} />;
    default:
      return renderSlot(tab, slots) ?? <PaneEmpty label="Nothing here yet" />;
  }
}

export function CaptainRightPane({ onTogglePanel, className, ...content }: CaptainRightPaneProps) {
  const baseId = useId();
  const { state, dispatch } = content.tabs;

  const half = (paneId: CaptainPaneId, pane: CaptainPane, sizeClass: string) => {
    const tab = activeTab(pane);
    const atTop = paneId === "top" || state.expanded === "bottom";
    const panelId = `${baseId}-${paneId}`;
    return (
      <section
        key={paneId}
        aria-label={tabLabel(tab)}
        className={cn(
          "flex min-h-0 min-w-0 flex-col overflow-hidden",
          !atTop && "border-t border-line",
          sizeClass,
        )}
      >
        <CaptainTabStrip
          pane={pane}
          label={paneId === "top" ? "Panel tabs" : "Lower panel tabs"}
          panelId={panelId}
          expanded={state.expanded === paneId}
          onActivate={(id) => dispatch({ type: "activate", pane: paneId, id })}
          onClose={(id) => dispatch({ type: "close", pane: paneId, id })}
          onNewTab={() => dispatch({ type: "open", tab: { kind: "new-tab" }, pane: paneId })}
          onToggleExpanded={() => dispatch({ type: "toggle-expanded", pane: paneId })}
          onTogglePanel={atTop ? onTogglePanel : undefined}
          className={cn(
            atTop && "desktop-drag h-12 md:pr-[calc(0.5rem+var(--desktop-controls-inset))]",
          )}
        />
        <div
          key={tabId(tab)}
          role="tabpanel"
          id={panelId}
          aria-labelledby={`${panelId}-${tabId(tab)}`}
          className="flex min-h-0 flex-1 flex-col"
        >
          <PaneContent tab={tab} paneId={paneId} {...content} />
        </div>
      </section>
    );
  };

  const split = state.bottom !== null && state.expanded === null;
  const topHeight = split
    ? cn("max-h-[65%] shrink-0", TOP_HEIGHTS[activeTab(state.top).kind] ?? "h-1/2")
    : "flex-1";

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-col", className)}>
      {state.expanded !== "bottom" && half("top", state.top, topHeight)}
      {state.bottom !== null && state.expanded !== "top" && half("bottom", state.bottom, "flex-1")}
    </div>
  );
}
