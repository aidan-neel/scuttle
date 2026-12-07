import { Popover } from "@base-ui/react/popover";
import {
  Check as CheckIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
} from "@mynaui/icons-react";
import type { GitBranchInfo, WorktreeInfo } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { MorphHeight, settleMorphedContent } from "@/components/ui/MorphHeight.tsx";
import { PillChevron, PillLabel, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { moveRovingFocus } from "@/lib/rovingFocus.ts";
import { cn } from "@/lib/utils";
import { worktreeLabel } from "@/lib/worktreeLabel.ts";
import { BranchList, TRAY_YIELDS_FIRST } from "./ComposerContextBar.tsx";
import type { CheckoutMode, NewThreadCheckoutState } from "./NewThreadCheckout.tsx";
import {
  ACTION_CLASS,
  LOCATION_POPUP_CLASS,
  LOCATION_POSITIONER_CLASS,
} from "./WorktreeLocationViews.tsx";

const MODES: Record<
  CheckoutMode,
  { readonly label: string; readonly short: string; readonly icon: UiIcon }
> = {
  "new-worktree": { label: "New worktree", short: "New worktree", icon: GitBranchIcon },
  "existing-worktree": { label: "Existing worktree", short: "Existing", icon: FolderIcon },
  local: { label: "Local checkout", short: "Local", icon: MonitorIcon },
};

const MODE_ORDER = ["new-worktree", "existing-worktree", "local"] as const;

const SEGMENTS = MODE_ORDER.map((value) => ({
  value,
  label: MODES[value].short,
  hint: MODES[value].label,
}));

const CAPTION: Record<CheckoutMode, string> = {
  "new-worktree": "Base branch",
  "existing-worktree": "Worktree",
  local: "Branch",
};

const worktreeName = (entry: WorktreeInfo) => entry.branch ?? worktreeLabel(entry.path);

export const checkoutTarget = (
  checkout: Pick<NewThreadCheckoutState, "mode" | "worktree">,
  branch: string | undefined,
): string | undefined => {
  if (checkout.mode !== "existing-worktree") return branch;

  return checkout.worktree === null ? undefined : worktreeName(checkout.worktree);
};

function WorktreeChoices({
  checkout,
  onPicked,
}: {
  readonly checkout: NewThreadCheckoutState;
  readonly onPicked: () => void;
}) {
  if (checkout.worktrees.length === 0) {
    return (
      <p className="px-2 py-2 text-label text-fg-muted">
        {checkout.loadingWorktrees ? "Loading worktrees…" : "No other worktrees"}
      </p>
    );
  }

  return (
    <div role="group" aria-label="Worktrees" onKeyDown={moveRovingFocus}>
      {checkout.worktrees.map((entry) => {
        const selected = entry.path === checkout.worktree?.path;
        return (
          <button
            key={entry.path}
            type="button"
            tabIndex={0}
            aria-pressed={selected}
            title={entry.path}
            data-roving-item
            onClick={() => {
              checkout.setWorktreePath(entry.path);
              onPicked();
            }}
            className={cn(ACTION_CLASS, "h-7 text-fg-secondary aria-pressed:text-fg")}
          >
            <Icon icon={GitBranchIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1 truncate">{worktreeName(entry)}</span>
            {selected && <Icon icon={CheckIcon} className="size-[0.9375rem] shrink-0" />}
          </button>
        );
      })}
    </div>
  );
}

function CheckoutChoices({
  checkout,
  branches,
  branch,
  onBranchChange,
  onPicked,
}: {
  readonly checkout: NewThreadCheckoutState;
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly branch: string | undefined;
  readonly onBranchChange: (branch: string) => void;
  readonly onPicked: () => void;
}) {
  const { mode } = checkout;

  return (
    <>
      <div className="px-2 pt-1.5 pb-0.5 text-meta font-medium text-fg-muted">{CAPTION[mode]}</div>
      {mode === "existing-worktree" ? (
        <WorktreeChoices checkout={checkout} onPicked={onPicked} />
      ) : (
        branch !== undefined && (
          <BranchList
            branches={branches}
            value={branch}
            onValueChange={(next) => {
              onBranchChange(next);
              onPicked();
            }}
          />
        )
      )}
    </>
  );
}

export function NewThreadCheckoutPicker({
  checkout,
  branches,
  branch,
  onBranchChange,
}: {
  readonly checkout: NewThreadCheckoutState;
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly branch: string | undefined;
  readonly onBranchChange: (branch: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const { mode } = checkout;
  const target = checkoutTarget(checkout, branch);
  const label = target === undefined ? MODES[mode].label : `${MODES[mode].label} · ${target}`;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`Checkout: ${label}`}
        className={pillTriggerClass(cn("max-w-[min(22rem,50vw)]", TRAY_YIELDS_FIRST), "bare")}
      >
        <Icon icon={MODES[mode].icon} />
        <PillLabel>{target ?? MODES[mode].label}</PillLabel>
        <PillChevron />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="start"
          sideOffset={6}
          className={LOCATION_POSITIONER_CLASS}
        >
          <Popover.Popup
            ref={popupRef}
            aria-label="Checkout and branch"
            initialFocus={() => popupRef.current?.querySelector("input") ?? true}
            className={LOCATION_POPUP_CLASS}
          >
            <MorphHeight>
              <div ref={bodyRef}>
                <CheckoutChoices
                  checkout={checkout}
                  branches={branches}
                  branch={branch}
                  onBranchChange={onBranchChange}
                  onPicked={() => setOpen(false)}
                />
              </div>
            </MorphHeight>
            <div className="-mx-1 mt-1 border-t border-edge px-1 pt-1">
              <SegmentedControl
                label="Checkout"
                value={mode}
                options={SEGMENTS}
                onValueChange={(next) => {
                  settleMorphedContent(bodyRef.current);
                  checkout.setMode(next);
                }}
              />
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
