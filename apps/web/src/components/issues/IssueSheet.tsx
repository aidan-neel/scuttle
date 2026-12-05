import { Menu } from "@base-ui/react/menu";
import {
  ChevronDown as ChevronDownIcon,
  ChevronUp as ChevronUpIcon,
  Copy as CopyIcon,
  DotsVertical as DotsVerticalIcon,
  ExternalLink as ExternalLinkIcon,
  Maximize as MaximizeIcon,
  MinimizeOne as MinimizeOneIcon,
  TrashTwo as TrashTwoIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { Agent, AgentIssue } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type MotionValue, motion } from "motion/react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { containSelectAll } from "@/lib/globalShortcuts.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { ISSUE_STATE_META } from "./issueMeta.ts";
import { IssueSheetBody } from "./IssueSheetBody.tsx";
import { columnPosition, type IssueSelection, stepDirection } from "./issueSheetModel.ts";
import { useIssueSheetPresence } from "./useIssueSheetMotion.ts";

const EDITABLE = "input, textarea, select, [contenteditable='true'], [role='combobox']";
const OWNS_ARROWS =
  "[role='menu'], [role='listbox'], [role='tablist'], [role='radiogroup'], [role='dialog'], [role='separator']";

interface IssueSheetProps {
  readonly selection: Exclude<IssueSelection, { readonly kind: "none" }>;
  readonly column: ReadonlyArray<AgentIssue>;
  readonly agents: ReadonlyArray<Agent>;
  readonly allIssues: ReadonlyArray<AgentIssue>;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly openProgress: MotionValue<number>;
  readonly onSelectIssue: (issue: AgentIssue) => void;
  readonly onClose: () => void;
  readonly issueHref: (issue: AgentIssue) => string;
}

function HeaderButton({
  label,
  disabled = false,
  onClick,
  children,
}: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <Button variant="ghost" size="icon" aria-label={label} disabled={disabled} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}

export function IssueSheet({
  selection,
  column,
  agents,
  allIssues,
  expanded,
  onExpandedChange,
  openProgress,
  onSelectIssue,
  onClose,
  issueHref,
}: IssueSheetProps) {
  const navigate = useNavigate();
  const { deleteIssue } = useWorkspaceActions();
  const sheetRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { isPresent, panelX, contentOpacity } = useIssueSheetPresence(openProgress);
  const issue = selection.kind === "found" ? selection.issue : null;
  const position = issue ? columnPosition(issue, column) : null;
  const owner = issue ? agents.find((agent) => agent.id === issue.agentId) : undefined;

  const issueId = issue?.id;
  useEffect(() => {
    const sheet = sheetRef.current;
    if (sheet === null || sheet.contains(document.activeElement)) return;
    sheet.focus({ preventScroll: true });
  }, [issueId]);

  const step = (direction: "previous" | "next") => {
    const target = position?.[direction];
    if (target) onSelectIssue(target);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    if (!event.currentTarget.contains(event.target)) return;
    containSelectAll(event);
    const target = event.target;
    if (event.key === "Escape") {
      event.preventDefault();
      if (target.closest(EDITABLE) && target !== event.currentTarget) {
        sheetRef.current?.focus({ preventScroll: true });
        return;
      }
      onClose();
      return;
    }
    const direction = stepDirection(event);
    if (direction === null || target.closest(EDITABLE) || target.closest(OWNS_ARROWS)) return;
    event.preventDefault();
    step(direction);
  };

  return (
    <aside
      ref={sheetRef}
      tabIndex={-1}
      inert={!isPresent}
      aria-labelledby={issue ? titleId : undefined}
      aria-label={issue ? undefined : "Issue not found"}
      onKeyDown={onKeyDown}
      data-issue-sheet=""
      className="pointer-events-none absolute inset-0 z-20 overflow-clip outline-none @min-[46rem]/board:left-auto @min-[46rem]/board:w-(--issue-sheet-full)"
    >
      <motion.div
        style={{ x: panelX }}
        className="pointer-events-auto flex h-full flex-col bg-canvas @min-[46rem]/board:border-l @min-[46rem]/board:border-line"
      >
        <motion.div style={{ opacity: contentOpacity }} className="flex min-h-0 flex-1 flex-col">
          <header className="desktop-drag flex h-11 shrink-0 items-center gap-1 border-b border-line pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-5">
            {issue ? (
              <>
                <span className="shrink-0 font-mono text-label font-medium text-fg-muted">
                  {issue.key}
                </span>
                {position && (
                  <span className="ml-2 min-w-0 truncate text-label text-fg-muted">
                    {position.index + 1} of {position.total} in{" "}
                    {ISSUE_STATE_META[issue.state].label}
                  </span>
                )}
              </>
            ) : null}
            <span className="flex-1" />
            {issue && (
              <>
                <HeaderButton
                  label="Previous issue"
                  disabled={!position?.previous}
                  onClick={() => step("previous")}
                >
                  <Icon icon={ChevronUpIcon} />
                </HeaderButton>
                <HeaderButton
                  label="Next issue"
                  disabled={!position?.next}
                  onClick={() => step("next")}
                >
                  <Icon icon={ChevronDownIcon} />
                </HeaderButton>
                <span className="hidden @min-[46rem]/board:contents">
                  <HeaderButton
                    label={expanded ? "Restore size" : "Expand"}
                    onClick={() => onExpandedChange(!expanded)}
                  >
                    <Icon icon={expanded ? MinimizeOneIcon : MaximizeIcon} />
                  </HeaderButton>
                </span>
                <Menu.Root>
                  <Tooltip content="More actions">
                    <Menu.Trigger
                      aria-label="More actions"
                      className="grid size-7 cursor-pointer place-items-center rounded-control text-fg-muted outline-none transition-colors hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus data-popup-open:bg-(--wash) data-popup-open:text-fg"
                    >
                      <Icon icon={DotsVerticalIcon} className="size-[1.0625rem]" />
                    </Menu.Trigger>
                  </Tooltip>
                  <MenuPopup label="Issue actions" align="end" className="min-w-44">
                    <Menu.Item
                      className={MENU_ITEM_CLASS}
                      onClick={() =>
                        void navigator.clipboard?.writeText(`${location.origin}${issueHref(issue)}`)
                      }
                    >
                      <Icon icon={CopyIcon} />
                      Copy link
                    </Menu.Item>
                    {owner && (
                      <Menu.Item
                        className={MENU_ITEM_CLASS}
                        onClick={() =>
                          void navigate({ to: "/bots/$agentId", params: { agentId: owner.id } })
                        }
                      >
                        <Icon icon={ExternalLinkIcon} />
                        Open {owner.name}
                      </Menu.Item>
                    )}
                    <MenuSeparator />
                    <Menu.Item
                      className={MENU_ITEM_DANGER_CLASS}
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Icon icon={TrashTwoIcon} />
                      Delete issue
                    </Menu.Item>
                  </MenuPopup>
                </Menu.Root>
              </>
            )}
            <HeaderButton label="Close issue" onClick={onClose}>
              <Icon icon={XIcon} />
            </HeaderButton>
          </header>

          {issue ? (
            <IssueSheetBody
              issue={issue}
              agents={agents}
              allIssues={allIssues}
              titleId={titleId}
              onSelectIssue={onSelectIssue}
            />
          ) : selection.kind === "missing" ? (
            <div className="flex flex-1 flex-col justify-center px-8 pb-16">
              <h2 className="text-body font-semibold text-fg">No issue named {selection.param}</h2>
              <p className="mt-1 text-label text-fg-muted">
                It was deleted, or the link has a typo.
              </p>
              <Button variant="secondary" size="md" className="mt-4 self-start" onClick={onClose}>
                Back to board
              </Button>
            </div>
          ) : (
            <div className="flex-1" aria-busy="true" />
          )}
        </motion.div>
      </motion.div>

      {issue && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={`Delete ${issue.key}?`}
          description="This removes the issue and its activity history from Scuttle."
          confirmLabel="Delete issue"
          onConfirm={async () => {
            await deleteIssue(issue.agentId, issue.id);
            onClose();
          }}
        />
      )}
    </aside>
  );
}
