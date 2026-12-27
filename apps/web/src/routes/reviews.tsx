import { Menu } from "@base-ui/react/menu";
import { Filter as FilterIcon, Plus as PlusIcon } from "@mynaui/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { useRef, useState } from "react";
import { PullDetailPage, PullDetailPane } from "@/components/pulls/PullDetailPane.tsx";
import { useElementWidth } from "@/components/pulls/pullDetailWidth.ts";
import { useDetailPaneFocus } from "@/components/pulls/useDetailPaneFocus.ts";
import { AutoReviewBar, AutoReviewPill } from "@/components/reviews/AutoReviewBar.tsx";
import type { TargetKind } from "@/components/reviews/newReviewDraft.ts";
import { ReviewDetail } from "@/components/reviews/ReviewDetail.tsx";
import {
  reviewDetailBounds,
  reviewFitsSplit,
  useReviewDetailWidth,
} from "@/components/reviews/reviewDetailWidth.ts";
import { ReviewList } from "@/components/reviews/ReviewList.tsx";
import { filterReviews, type ReviewFilter } from "@/components/reviews/reviewModel.ts";
import {
  LoadFailure,
  ReviewListSkeleton,
  ReviewsEmpty,
  ReviewsFilteredEmpty,
} from "@/components/reviews/ReviewStates.tsx";
import { ReviewTabStrip, type TabOption } from "@/components/reviews/ReviewTabStrip.tsx";
import { useReviews, useReviewSettings } from "@/components/reviews/useReviews.ts";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { MenuPopup, MenuRadioItem } from "@/components/ui/Menu.tsx";
import { preloadableLazy } from "@/components/ui/preloadableLazy.ts";
import { ToolbarSearch } from "@/components/ui/ToolbarSearch.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useMediaQuery } from "@/lib/sidebarDrawer.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

const LazyNewReviewDialog = preloadableLazy(() =>
  import("@/components/reviews/NewReviewDialog.tsx").then((m) => m.NewReviewDialog),
);

interface ReviewsSearch {
  readonly review?: string;
  readonly new?: 1;
}

export const Route = createFileRoute("/reviews")({
  validateSearch: (search: Record<string, unknown>): ReviewsSearch => {
    const review = search["review"];
    const isNew = String(search["new"]) === "1";
    return {
      ...(typeof review === "string" && review.length > 0 ? { review } : {}),
      ...(isNew ? { new: 1 } : {}),
    };
  },
  component: ReviewsPage,
});

const ALL_PROJECTS = "all";
const SPLIT_QUERY = "(width >= 72rem)";

const TABS: ReadonlyArray<TabOption<ReviewFilter>> = [
  { id: "all", label: "All" },
  { id: "running", label: "Running" },
  { id: "findings", label: "Findings" },
  { id: "clean", label: "Clean" },
];

function ReviewsPage() {
  const projects = useWorkspaceSelector((state) => state.projects);
  const { review: selectedId, new: isNew } = Route.useSearch();
  const navigate = Route.useNavigate();
  const wide = useMediaQuery(SPLIT_QUERY);
  const state = useReviews();
  const settings = useReviewSettings();
  const [tab, setTab] = useState<ReviewFilter>("all");
  const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS);
  const [query, setQuery] = useState("");
  const [newKind, setNewKind] = useState<TargetKind>("pull_request");
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();
  const detailWidth = useReviewDetailWidth();
  const panesRef = useRef<HTMLDivElement>(null);

  const reviews = state.kind === "ready" ? state.value : [];
  const visible = filterReviews(reviews, {
    tab,
    query,
    projectId: projectFilter === ALL_PROJECTS ? null : projectFilter,
  });
  const reviewSettings = settings.state.kind === "ready" ? settings.state.value : null;
  const projectsWithReviews = projects.filter((project) =>
    reviews.some((review) => review.projectId === project.id),
  );
  const detailShown = wide && selectedId !== undefined;
  const panesWidth = useElementWidth(panesRef, detailShown ? undefined : reviewFitsSplit);
  const split = wide && reviewFitsSplit(panesWidth);
  const filtered = tab !== "all" || projectFilter !== ALL_PROJECTS || query.trim().length > 0;

  useDetailPaneFocus(selectedId ?? null, split);

  const closeDetail = () => {
    void navigate({ to: "/reviews", search: {}, replace: true });
  };

  const setDialogOpen = (open: boolean) => {
    void navigate({
      to: "/reviews",
      search: {
        ...(selectedId === undefined ? {} : { review: selectedId }),
        ...(open ? { new: 1 } : {}),
      },
      replace: true,
    });
  };

  const openDialog = (kind: TargetKind, opener: HTMLElement) => {
    rememberOpener(opener);
    setNewKind(kind);
    setDialogOpen(true);
  };

  const listHeader = (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      className={cn(
        "desktop-drag flex h-12 shrink-0 items-center gap-2 pr-3 pl-4",
        !detailShown && "md:pr-[calc(0.75rem+var(--desktop-controls-inset))]",
      )}
    >
      <ExpandSidebarButton
        className="-mr-1"
        contentClassName="pr-1"
        buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
      />
      <h1 className="mr-1 shrink-0 whitespace-nowrap text-[0.9375rem] font-medium tracking-[-0.01em] text-fg">
        Reviews
      </h1>
      <div className="desktop-no-drag hidden @min-[36rem]/reviews:block">
        <ReviewTabStrip label="Review filters" tabs={TABS} value={tab} onChange={setTab} />
      </div>
      <div className="flex-1" />
      {reviewSettings !== null && <AutoReviewPill settings={reviewSettings} />}
      <ToolbarSearch label="Search reviews" value={query} onChange={setQuery} />
      <Menu.Root modal={false}>
        <Menu.Trigger
          aria-label="Filter by project"
          title={projects.find((project) => project.id === projectFilter)?.name ?? "All projects"}
          className={buttonClass(
            "ghost",
            "icon",
            cn(
              "desktop-no-drag data-popup-open:bg-(--wash)",
              projectFilter !== ALL_PROJECTS && "bg-fg/6 text-fg",
            ),
          )}
        >
          <Icon icon={FilterIcon} />
        </Menu.Trigger>
        <MenuPopup label="Filter by project" align="end" className="min-w-48">
          <Menu.RadioGroup value={projectFilter} onValueChange={setProjectFilter}>
            <MenuRadioItem value={ALL_PROJECTS}>All projects</MenuRadioItem>
            {projectsWithReviews.map((project) => (
              <MenuRadioItem key={project.id} value={project.id}>
                <span className="truncate">{project.name}</span>
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
        </MenuPopup>
      </Menu.Root>
      <Button
        variant="primary"
        aria-label="New review"
        onClick={(event) => openDialog("pull_request", event.currentTarget)}
        className="desktop-no-drag"
      >
        <Icon icon={PlusIcon} />
        <span className="hidden @min-[42rem]/reviews:inline">New review</span>
      </Button>
    </header>
  );

  const list =
    state.kind === "loading" ? (
      <ReviewListSkeleton />
    ) : state.kind === "error" ? (
      <LoadFailure title="Could not load reviews" message={state.message} onRetry={state.retry} />
    ) : visible.length > 0 ? (
      <ReviewList reviews={visible} selectedId={selectedId ?? null} />
    ) : filtered ? (
      <ReviewsFilteredEmpty tab={query.trim().length > 0 ? "all" : tab} />
    ) : (
      <ReviewsEmpty
        autoReviewOn={reviewSettings?.autoReviewEnabled ?? null}
        onReviewUncommitted={(opener) => openDialog("uncommitted", opener)}
        onReviewPull={(opener) => openDialog("pull_request", opener)}
        onTurnOn={() => settings.update({ autoReviewEnabled: true })}
      />
    );

  const body = selectedId !== undefined && (
    <ReviewDetail
      reviewId={selectedId}
      summary={reviews.find((review) => review.id === selectedId)}
      showBack={!split}
    />
  );

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div ref={panesRef} className="flex min-h-0 flex-1">
        {(split || selectedId === undefined) && (
          <div className="@container/reviews flex min-h-0 min-w-0 flex-1 flex-col">
            {listHeader}
            <div className="shrink-0 px-3 pb-1.5 @min-[36rem]/reviews:hidden">
              <ReviewTabStrip label="Review filters" tabs={TABS} value={tab} onChange={setTab} />
            </div>
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
              {reviewSettings !== null && (
                <AutoReviewBar
                  settings={reviewSettings}
                  saveError={settings.saveError}
                  onUpdate={settings.update}
                />
              )}
              {list}
            </div>
          </div>
        )}

        {selectedId !== undefined && !split && (
          <PullDetailPage label="Review" contentKey={selectedId} onClose={closeDetail}>
            {body}
          </PullDetailPage>
        )}

        {split && (
          <AnimatePresence initial={false}>
            {selectedId !== undefined && (
              <PullDetailPane
                key="detail"
                label="Review"
                width={detailWidth.width}
                bounds={reviewDetailBounds(panesWidth)}
                contentKey={selectedId}
                onResize={detailWidth.resize}
                onResizeEnd={detailWidth.commit}
                onReset={detailWidth.reset}
                onClose={closeDetail}
              >
                {body}
              </PullDetailPane>
            )}
          </AnimatePresence>
        )}
      </div>

      <LazyMount when={isNew === 1} onDismiss={() => setDialogOpen(false)}>
        <LazyNewReviewDialog
          open={isNew === 1}
          initialKind={newKind}
          settings={reviewSettings}
          onOpenChange={setDialogOpen}
          onCreated={(review) => {
            void navigate({ to: "/reviews", search: { review: review.id }, replace: true });
          }}
          returnFocus={returnFocus}
        />
      </LazyMount>
    </section>
  );
}
