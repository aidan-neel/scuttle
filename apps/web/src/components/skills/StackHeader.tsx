import { Menu } from "@base-ui/react/menu";
import {
  EditOne as EditOneIcon,
  GitBranch as GitBranchIcon,
  Plus as PlusIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import type { KeyboardEvent } from "react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { STACK_VIEWS, type StackView } from "@/lib/stackView.ts";
import { cn } from "@/lib/utils.ts";

export const STACK_PANEL_ID = "agent-stack-panel";
export const stackTabId = (view: StackView): string => `agent-stack-tab-${view}`;

const VIEW_LABELS: Record<StackView, string> = {
  skills: "Skills",
  instructions: "Instructions",
  sync: "Sync",
  invocations: "Invocations",
};

interface StackHeaderProps {
  readonly view: StackView;
  readonly syncNeedsAttention: boolean;
  readonly busy: boolean;
  readonly onViewChange: (view: StackView) => void;
  readonly onRescan: () => void;
  readonly onWriteSkill: () => void;
  readonly onAddFromGit: () => void;
  readonly onSync: () => void;
}

export function StackHeader({
  view,
  syncNeedsAttention,
  busy,
  onViewChange,
  onRescan,
  onWriteSkill,
  onAddFromGit,
  onSync,
}: StackHeaderProps) {
  return (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      className="desktop-drag grid shrink-0 grid-cols-[1fr_auto] items-center gap-2 py-2 pr-[calc(1rem+var(--desktop-controls-inset))] pl-4 md:h-12 md:grid-cols-[1fr_auto_1fr] md:py-0"
    >
      <div className="flex min-h-7 min-w-0 items-center gap-2">
        <ExpandSidebarButton
          className="-mr-2"
          contentClassName="pr-2"
          buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
        />
        <h1 className="truncate text-body font-medium text-fg">Agent stack</h1>
      </div>

      <StackTabs view={view} syncNeedsAttention={syncNeedsAttention} onViewChange={onViewChange} />

      <div className="desktop-no-drag flex items-center justify-end gap-1.5">
        {view === "skills" && (
          <>
            <Button variant="ghost" size="md" disabled={busy} onClick={onRescan}>
              <Icon icon={RefreshIcon} />
              Rescan
            </Button>
            <AddSkillMenu onWriteSkill={onWriteSkill} onAddFromGit={onAddFromGit} />
          </>
        )}
        {view === "sync" && (
          <Button variant="keycap" size="md" disabled={busy} onClick={onSync}>
            <Icon icon={RefreshIcon} />
            {busy ? "Syncing…" : "Sync now"}
          </Button>
        )}
      </div>
    </header>
  );
}

const TAB_STEPS: Partial<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 };

function StackTabs({
  view,
  syncNeedsAttention,
  onViewChange,
}: {
  readonly view: StackView;
  readonly syncNeedsAttention: boolean;
  readonly onViewChange: (view: StackView) => void;
}) {
  const moveSelection = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = TAB_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const count = STACK_VIEWS.length;
    const next = STACK_VIEWS[(STACK_VIEWS.indexOf(view) + step + count) % count] ?? view;
    onViewChange(next);
    document.getElementById(stackTabId(next))?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Agent stack views"
      onKeyDown={moveSelection}
      className="desktop-no-drag flex h-7 items-center gap-1 max-md:order-last max-md:col-span-2 max-md:-ml-2.5"
    >
      {STACK_VIEWS.map((candidate) => {
        const selected = candidate === view;
        return (
          <button
            key={candidate}
            id={stackTabId(candidate)}
            type="button"
            role="tab"
            tabIndex={selected ? 0 : -1}
            aria-selected={selected}
            aria-controls={selected ? STACK_PANEL_ID : undefined}
            onClick={() => onViewChange(candidate)}
            className={cn(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-control px-2.5 text-label outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
              selected
                ? "bg-selected font-medium text-fg"
                : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
            )}
          >
            {VIEW_LABELS[candidate]}
            {candidate === "sync" && syncNeedsAttention && (
              <span className="size-1.5 shrink-0 rotate-45 rounded-[1px] bg-warning">
                <span className="sr-only">, needs attention</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function AddSkillMenu({
  onWriteSkill,
  onAddFromGit,
}: {
  readonly onWriteSkill: () => void;
  readonly onAddFromGit: () => void;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger render={<Button variant="keycap" size="md" />}>
        <Icon icon={PlusIcon} />
        Add skill
      </Menu.Trigger>
      <MenuPopup align="end" label="Add skill">
        <Menu.Item className={MENU_ITEM_CLASS} onClick={onWriteSkill}>
          <Icon icon={EditOneIcon} />
          <span>Write a skill</span>
        </Menu.Item>
        <Menu.Item className={MENU_ITEM_CLASS} onClick={onAddFromGit}>
          <Icon icon={GitBranchIcon} />
          <span>Add from Git</span>
        </Menu.Item>
      </MenuPopup>
    </Menu.Root>
  );
}
