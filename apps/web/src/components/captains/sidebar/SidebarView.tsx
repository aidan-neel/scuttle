import { EditOne, PanelLeft, Search } from "@mynaui/icons-react";
import type { FolderId, ThreadId } from "@scuttle/shared/ids";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ScuttleMark } from "@/components/ui/ScuttleLogo.tsx";
import { rootLocation } from "@/lib/workspaceScope.ts";
import { cn } from "@/lib/utils";
import { type PrChipState, SectionHeader } from "../primitives/index.ts";
import { BulkActionBar } from "./BulkActionBar.tsx";
import { CaptainSection } from "./CaptainSection.tsx";
import { FolderSection } from "./FolderSection.tsx";
import { RowMenu } from "./RowMenu.tsx";
import { SETTLED_PAGE, SettledSection } from "./SettledSection.tsx";
import { SidebarConfirmDialog } from "./SidebarConfirmDialog.tsx";
import {
  type SidebarActions,
  type SidebarConfirm,
  SidebarContext,
  type ThreadRowExtras,
} from "./sidebarContext.ts";
import { SidebarControls } from "./SidebarControls.tsx";
import { SidebarIconBar } from "./SidebarIconBar.tsx";
import {
  buildSidebar,
  isFiltering,
  NO_FILTERS,
  type SidebarFilters,
  type SidebarInput,
  type ThreadItem,
} from "./sidebarModel.ts";
import { useSidebarPrefs } from "./sidebarPrefs.ts";
import { ThreadRow } from "./ThreadRow.tsx";
import { useSelection } from "./useSelection.ts";

export interface SidebarShellProps {
  readonly onSearch: () => void;
  readonly onNewThread: () => void;
  readonly onCollapse: () => void;
  readonly onNewCaptain?: () => void;
  readonly onOpenCaptainSettings?: (captainId: ThreadId) => void;
  readonly rowExtras?: ThreadRowExtras;
  /** Off when the window's own title bar already shows it. */
  readonly showLogo?: boolean;
  /** Sits above the page icons. */
  readonly footer?: ReactNode;
  /** Pull request state by thread id. */
  readonly prStates?: Readonly<Record<string, PrChipState>>;
  readonly className?: string;
}

const NO_PRS: Readonly<Record<string, PrChipState>> = {};

/** The sidebar without its data loading. */
export function SidebarView({
  input,
  loading,
  activeThreadId,
  actions,
  failed,
  onSearch,
  onNewThread,
  onCollapse,
  onNewCaptain,
  onOpenCaptainSettings,
  rowExtras,
  showLogo = true,
  footer,
  prStates = NO_PRS,
  className,
}: SidebarShellProps & {
  readonly input: SidebarInput;
  readonly loading: boolean;
  readonly activeThreadId: string | null;
  readonly actions: SidebarActions;
  readonly failed: boolean;
}) {
  const [prefs, setPrefs] = useSidebarPrefs();
  const [filters, setFilters] = useState<SidebarFilters>(NO_FILTERS);
  const [confirm, setConfirm] = useState<SidebarConfirm | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<FolderId | null>(null);
  const [settledOpen, setSettledOpen] = useState(false);
  const [settledShown, setSettledShown] = useState(SETTLED_PAGE);

  const model = buildSidebar(input, prefs.groupBy, filters);
  const unfiltered = isFiltering(filters) ? buildSidebar(input, prefs.groupBy, NO_FILTERS) : model;
  const selectable: ReadonlyArray<ThreadItem> = [
    ...model.captains.flatMap(({ crew }) => crew),
    ...model.pinned,
    ...model.folders.flatMap(({ folder, items }) => (folder.collapsed ? [] : items)),
    ...model.groups.flatMap(({ items }) => items),
    ...(settledOpen ? model.settled.slice(0, settledShown) : []),
  ];
  const selection = useSelection(selectable.map(({ thread }) => thread.id));
  const selected = selectable.flatMap(({ thread }) =>
    selection.ids.has(thread.id) ? [thread] : [],
  );
  const noThreads = model.groups.every(({ items }) => items.length === 0);

  return (
    <SidebarContext
      value={{
        activeThreadId,
        density: prefs.density,
        prStates,
        captains: unfiltered.captains,
        folders: input.folders,
        tags: model.tags,
        selection,
        actions,
        confirm: setConfirm,
        renamingFolderId,
        setRenamingFolderId,
        onOpenCaptainSettings,
        rowExtras,
      }}
    >
      <div
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || selection.ids.size === 0) return;
          event.stopPropagation();
          selection.clear();
        }}
        className={cn("relative flex h-full w-62 shrink-0 flex-col bg-chrome px-2", className)}
      >
        <header
          onDoubleClick={handleDesktopDragDoubleClick}
          className="desktop-drag flex h-13 shrink-0 items-center gap-0.5 pr-1 pl-[max(0.5rem,calc(var(--desktop-mac-left-inset)-0.5rem))]"
        >
          {showLogo && (
            <Link
              {...rootLocation()}
              tabIndex={0}
              aria-label="Scuttle"
              data-sidebar-logo=""
              className="rounded-chip outline-none focus-visible:shadow-focus"
            >
              <ScuttleMark className="-mx-[0.1875rem] size-7" />
            </Link>
          )}
          <div className="flex-1" />
          <div data-sidebar-actions="" className="flex items-center gap-0.5">
            <Button variant="ghost" size="icon" aria-label="Search" onClick={onSearch}>
              <Icon icon={Search} />
            </Button>
            <Button variant="ghost" size="icon" aria-label="New thread" onClick={onNewThread}>
              <Icon icon={EditOne} />
            </Button>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Collapse sidebar"
            data-sidebar-toggle="collapse"
            onClick={onCollapse}
          >
            <Icon icon={PanelLeft} />
          </Button>
        </header>

        <RowMenu
          model={model}
          className={cn(
            "-mx-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 pl-2 [scrollbar-gutter:stable]",
            selected.length > 0 && "pb-20",
          )}
        >
          <CaptainSection captains={model.captains} onNewCaptain={onNewCaptain} />
          {model.pinned.length > 0 && (
            <section aria-label="Pinned" className="mt-2.5 first:mt-0">
              <SectionHeader title="Pinned" />
              <ThreadList items={model.pinned} />
            </section>
          )}
          {prefs.groupBy !== "none" && <FolderSection folders={model.folders} />}
          <section aria-label="Threads" className="mt-2.5 first:mt-0">
            <div className="relative">
              <SectionHeader title="Threads" />
              <div className="absolute inset-y-0 right-0.5 flex items-center">
                <SidebarControls
                  prefs={prefs}
                  onPrefsChange={setPrefs}
                  filters={filters}
                  onFiltersChange={setFilters}
                  tags={model.tags}
                />
              </div>
            </div>
            {model.groups.map(({ key, label, items }) =>
              label === null ? (
                <ThreadList key={key} items={items} />
              ) : (
                <section key={key} aria-label={label} className="[&+&]:mt-1.5">
                  <h3 className="flex h-6 items-center px-2 text-meta font-medium text-fg-muted">
                    <span className="truncate">{label}</span>
                  </h3>
                  <ThreadList items={items} />
                </section>
              ),
            )}
            {noThreads && !loading && (
              <p className="flex h-7 items-center px-2 text-label text-fg-faint">
                {isFiltering(filters) ? "No matches" : "No threads"}
              </p>
            )}
          </section>
          <SettledSection
            items={model.settled}
            open={settledOpen}
            onOpenChange={setSettledOpen}
            shown={settledShown}
            onShowMore={() => setSettledShown((count) => count + SETTLED_PAGE)}
          />
        </RowMenu>

        {failed && (
          <p role="alert" className="px-2 py-1.5 text-label text-danger">
            Couldn't save. Try again.
          </p>
        )}
        <BulkActionBar threads={selected} />
        {footer}
        <SidebarIconBar />
        <SidebarConfirmDialog
          confirm={confirm}
          actions={actions}
          onClose={() => setConfirm(null)}
        />
      </div>
    </SidebarContext>
  );
}

function ThreadList({ items }: { readonly items: ReadonlyArray<ThreadItem> }) {
  return (
    <ul>
      {items.map((item) => (
        <ThreadRow key={item.thread.id} item={item} />
      ))}
    </ul>
  );
}
