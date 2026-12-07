import { Popover } from "@base-ui/react/popover";
import {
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
import { cn } from "@/lib/utils";
import { worktreeLabel } from "@/lib/worktreeLabel.ts";
import { TRAY_YIELDS_FIRST } from "./ComposerContextBar.tsx";
import type { CheckoutMode, NewThreadCheckoutState } from "./NewThreadCheckout.tsx";
import { BranchList, SearchList } from "./SearchList.tsx";
import { LOCATION_POPUP_CLASS, LOCATION_POSITIONER } from "./WorktreeLocationViews.tsx";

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

const PLACEHOLDER: Record<Exclude<CheckoutMode, "existing-worktree">, string> = {
  "new-worktree": "Search base branch…",
  local: "Search branch…",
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
  const { worktrees } = checkout;
  if (worktrees.length === 0) {
    return (
      <p className="px-2 py-5 text-center text-label text-fg-muted">
        {checkout.loadingWorktrees ? "Loading worktrees…" : "No other worktrees"}
      </p>
    );
  }

  const byPath = new Map(worktrees.map((entry) => [entry.path, entry]));
  const nameOf = (path: string) => {
    const entry = byPath.get(path);
    return entry === undefined ? worktreeLabel(path) : worktreeName(entry);
  };

  return (
    <SearchList
      items={worktrees.map((entry) => entry.path)}
      value={checkout.worktree?.path ?? null}
      onValueChange={checkout.setWorktreePath}
      onPicked={onPicked}
      label="Worktrees"
      noun="worktrees"
      placeholder="Search worktrees…"
      icon={FolderIcon}
      itemLabel={nameOf}
      itemTitle={(path) => path}
    />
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
  if (mode === "existing-worktree") {
    return <WorktreeChoices checkout={checkout} onPicked={onPicked} />;
  }

  return (
    branch !== undefined && (
      <BranchList
        key={mode}
        branches={branches}
        value={branch}
        placeholder={PLACEHOLDER[mode]}
        onValueChange={onBranchChange}
        onPicked={onPicked}
      />
    )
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
        <Popover.Positioner {...LOCATION_POSITIONER}>
          <Popover.Popup
            ref={popupRef}
            aria-label="Checkout and branch"
            initialFocus={() => popupRef.current?.querySelector("input") ?? true}
            className={LOCATION_POPUP_CLASS}
          >
            <MorphHeight>
              <div ref={bodyRef} className="p-1">
                <CheckoutChoices
                  checkout={checkout}
                  branches={branches}
                  branch={branch}
                  onBranchChange={onBranchChange}
                  onPicked={() => setOpen(false)}
                />
              </div>
            </MorphHeight>
            <div className="px-1 pb-1">
              <SegmentedControl
                label="Checkout"
                className="[--segment-radius:0.25rem]"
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
