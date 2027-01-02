import {
  EditOne as EditOneIcon,
  GitPullRequest,
  Kanban as KanbanIcon,
  Search as SearchIcon,
  Users as UsersIcon,
} from "@mynaui/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import type { RefObject } from "react";
import { ReviewsNavLink } from "@/components/reviews/ReviewsNavLink.tsx";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { type PrimaryDestination, primaryDestinationOf } from "./destinations.ts";
import { NavRowLabel } from "./NavRowLabel.tsx";
import { navRowClass } from "./sidebarRow.ts";
import { useNeedsYouCount } from "./useNeedsYouCount.ts";

interface SidebarQuickLinksProps {
  readonly onNewThread: () => void;
  readonly onSearch: () => void;
  readonly newThreadRef: RefObject<HTMLButtonElement | null>;
}

interface DestinationLinkProps {
  readonly to: "/work" | "/agents" | "/pulls";
  readonly label: string;
  readonly icon: UiIcon;
  readonly active: boolean;
  readonly waiting?: number;
}

function DestinationLink({ to, label, icon, active, waiting = 0 }: DestinationLinkProps) {
  return (
    <Link
      to={to}
      aria-label={
        waiting > 0 ? `${label}, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : label
      }
      aria-current={active ? "page" : undefined}
      tabIndex={0}
      className={navRowClass(active)}
    >
      <NavRowLabel icon={icon} label={label} active={active} />
      {waiting > 0 && (
        <span className="shrink-0 text-meta text-attention tabular-nums">{waiting}</span>
      )}
    </Link>
  );
}

export function SidebarQuickLinks({ onNewThread, onSearch, newThreadRef }: SidebarQuickLinksProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const waiting = useNeedsYouCount();
  const current: PrimaryDestination | null = primaryDestinationOf(pathname);

  return (
    <div className="flex shrink-0 flex-col">
      <div data-sidebar-actions="" className="flex flex-col">
        <button
          ref={newThreadRef}
          type="button"
          tabIndex={0}
          aria-label="New thread"
          aria-current={current === "new-thread" ? "page" : undefined}
          onClick={onNewThread}
          className={navRowClass(current === "new-thread")}
        >
          <NavRowLabel icon={EditOneIcon} label="New thread" active={current === "new-thread"} />
        </button>
        <button
          type="button"
          tabIndex={0}
          aria-label={`Search (${formatShortcut(IS_MAC, ["mod"], "K")})`}
          onClick={onSearch}
          className={`group/search ${navRowClass(false)}`}
        >
          <NavRowLabel icon={SearchIcon} label="Search" />
          <span className="shrink-0 text-meta text-fg-faint opacity-0 transition-opacity duration-(--dur-hover) group-hover/search:opacity-100 group-focus-visible/search:opacity-100">
            {formatShortcut(IS_MAC, ["mod"], "K")}
          </span>
        </button>
      </div>
      <nav aria-label="Pages" className="mt-3 flex flex-col">
        <DestinationLink
          to="/work"
          label="Work"
          icon={KanbanIcon}
          active={current === "work"}
          waiting={waiting}
        />
        <DestinationLink
          to="/agents"
          label="Agents"
          icon={UsersIcon}
          active={current === "agents"}
        />
        <DestinationLink
          to="/pulls"
          label="Pull requests"
          icon={GitPullRequest}
          active={current === "pulls"}
        />
        <ReviewsNavLink active={current === "reviews"} />
      </nav>
    </div>
  );
}
