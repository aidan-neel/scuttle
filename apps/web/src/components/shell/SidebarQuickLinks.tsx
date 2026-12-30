import {
  EditOne as EditOneIcon,
  GitPullRequest as GitPullRequestIcon,
  ListCheck as ListCheckIcon,
  Search as SearchIcon,
} from "@mynaui/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import type { RefObject } from "react";
import { ReviewsNavLink } from "@/components/reviews/ReviewsNavLink.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { NavRowLabel } from "./NavRowLabel.tsx";
import { navRowClass } from "./sidebarRow.ts";

interface SidebarQuickLinksProps {
  readonly onNewThread: () => void;
  readonly onSearch: () => void;
  readonly newThreadRef: RefObject<HTMLButtonElement | null>;
}

export function SidebarQuickLinks({ onNewThread, onSearch, newThreadRef }: SidebarQuickLinksProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const needsYouCount = useWorkspaceSelector((s) => s.needsYouIssueCount);
  const isHome = pathname === "/";
  const isIssues = pathname === "/issues";
  const isPulls = pathname === "/pulls";

  return (
    <div className="flex shrink-0 flex-col">
      <div data-sidebar-actions="" className="flex flex-col">
        <button
          ref={newThreadRef}
          type="button"
          tabIndex={0}
          aria-label="New thread"
          aria-current={isHome ? "page" : undefined}
          onClick={onNewThread}
          className={navRowClass(isHome)}
        >
          <NavRowLabel icon={EditOneIcon} label="New thread" active={isHome} />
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
      <nav aria-label="Pages" className="flex flex-col">
        <Tooltip content={needsYouCount > 0 ? `${needsYouCount} need you` : undefined}>
          <Link
            to="/issues"
            aria-label="Issues"
            aria-current={isIssues ? "page" : undefined}
            tabIndex={0}
            className={navRowClass(isIssues)}
          >
            <NavRowLabel icon={ListCheckIcon} label="Issues" active={isIssues} />
            {needsYouCount > 0 && (
              <span className="shrink-0 text-meta text-fg-muted tabular-nums">{needsYouCount}</span>
            )}
          </Link>
        </Tooltip>
        <Link
          to="/pulls"
          aria-label="Pull requests"
          aria-current={isPulls ? "page" : undefined}
          tabIndex={0}
          className={navRowClass(isPulls)}
        >
          <NavRowLabel icon={GitPullRequestIcon} label="Pull requests" active={isPulls} />
        </Link>
        <ReviewsNavLink active={pathname === "/reviews"} />
      </nav>
    </div>
  );
}
