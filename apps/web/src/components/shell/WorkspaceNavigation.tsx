import { ArrowLeft, ArrowRight, PanelLeft } from "@mynaui/icons-react";
import { useCanGoBack, useRouter } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { NarrowSidebarButton } from "./NarrowSidebarButton.tsx";

export interface WorkspaceNavigationProps {
  readonly sidebar: "expanded" | "collapsed" | "drawer-open" | "drawer-closed";
  readonly onToggleSidebar: () => void;
}

function subscribeToNavigation(notify: () => void) {
  window.navigation?.addEventListener("currententrychange", notify);
  return () => window.navigation?.removeEventListener("currententrychange", notify);
}

const canGoForward = () => window.navigation?.canGoForward ?? true;

export function WorkspaceNavigation({ sidebar, onToggleSidebar }: WorkspaceNavigationProps) {
  const { history } = useRouter();
  const canGoBack = useCanGoBack();
  const forward = useSyncExternalStore(subscribeToNavigation, canGoForward);
  const expanded = sidebar === "expanded";
  return (
    <div className="desktop-no-drag mr-3 flex shrink-0 items-center gap-0.5">
      {sidebar === "drawer-open" || sidebar === "drawer-closed" ? (
        <NarrowSidebarButton open={sidebar === "drawer-open"} onToggle={onToggleSidebar} />
      ) : (
        <Button
          variant="ghost"
          size="icon"
          aria-label={expanded ? "Collapse sidebar" : "Expand sidebar"}
          aria-expanded={expanded}
          data-sidebar-toggle={expanded ? "collapse" : "expand"}
          onClick={onToggleSidebar}
          tooltipSide="bottom"
        >
          <Icon icon={PanelLeft} />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label="Go back"
        disabled={!canGoBack}
        onClick={() => history.back()}
        className="ml-1.5 @max-[24rem]/header:hidden"
      >
        <Icon icon={ArrowLeft} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Go forward"
        className="@max-[24rem]/header:hidden"
        disabled={!forward}
        onClick={() => history.forward()}
      >
        <Icon icon={ArrowRight} />
      </Button>
    </div>
  );
}
