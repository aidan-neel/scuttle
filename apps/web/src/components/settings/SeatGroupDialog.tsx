import { Dialog } from "@base-ui/react/dialog";
import {
  ArrowDown as ArrowDownIcon,
  ArrowUp as ArrowUpIcon,
  Plus as PlusIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import {
  type ModelSelection,
  type ProviderSnapshot,
  REVIEW_LIMITS,
  reviewGroupError,
} from "@scuttle/contracts";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { RolePicker } from "./RolePicker.tsx";
import { moveSeat, pickNextSeat, type SeatGroup, type Seats } from "./seatGroups.ts";

export function SeatGroupDialog({
  group,
  title,
  description,
  draft,
  inheritedFrom,
  overridden,
  resetLabel,
  providers,
  fallbackSelection,
  onDraftChange,
  onSave,
  onReset,
  onClose,
}: {
  readonly group: SeatGroup;
  readonly title: string;
  readonly description: string;
  readonly draft: Seats | null;
  readonly inheritedFrom: string | null;
  readonly overridden: boolean;
  readonly resetLabel: string;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly fallbackSelection: ModelSelection;
  readonly onDraftChange: (next: Seats) => void;
  readonly onSave: (seats: Seats) => void;
  readonly onReset: () => void;
  readonly onClose: () => void;
}) {
  const seats = draft ?? [];
  const { min, max } = REVIEW_LIMITS[group];
  const error = reviewGroupError(group, seats);

  return (
    <DialogShell
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="top-[12vh] max-h-[80dvh] w-[min(33rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <div className="flex flex-col gap-1.5 px-5 pt-5 pr-12 pb-4">
        <DialogTitle>{title + " seats"}</DialogTitle>
        <Dialog.Description className="text-label leading-5 text-pretty text-fg-muted">
          {description}. Seat 1 is your preferred reviewer.
          {inheritedFrom && ` Inherited from ${inheritedFrom}; saving creates an override here.`}
        </Dialog.Description>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">
        {seats.length > 0 ? (
          <ol aria-label={title + " seats"} className="flex flex-col">
            {seats.map((seat, index) => (
              <li
                key={index}
                className="flex h-12 items-center gap-2.5 border-t border-dialog-line first:border-t-0"
              >
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-fg/6 text-meta text-fg-muted tabular-nums">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <RolePicker
                    label={title + " seat " + (index + 1)}
                    selection={seat}
                    providers={providers}
                    onChange={(next) => onDraftChange(seats.with(index, next))}
                  />
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move seat ${index + 1} up`}
                    disabled={index === 0}
                    onClick={() => onDraftChange(moveSeat(seats, index, -1))}
                  >
                    <Icon icon={ArrowUpIcon} className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move seat ${index + 1} down`}
                    disabled={index === seats.length - 1}
                    onClick={() => onDraftChange(moveSeat(seats, index, 1))}
                  >
                    <Icon icon={ArrowDownIcon} className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove seat ${index + 1}`}
                    className="hover:text-danger"
                    onClick={() => onDraftChange(seats.filter((_, i) => i !== index))}
                  >
                    <Icon icon={TrashIcon} className="size-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-card bg-fg/[0.03] px-4 py-5 text-center text-label text-fg-muted">
            No seats yet. Add at least {min} to turn on {title.toLowerCase()}.
          </p>
        )}

        <div className="flex items-center justify-between gap-3 pt-2 pb-4">
          <Button
            variant="outline"
            size="md"
            disabled={seats.length >= max}
            onClick={() =>
              onDraftChange([...seats, pickNextSeat(providers, seats, fallbackSelection)])
            }
          >
            <Icon icon={PlusIcon} />
            Add seat
          </Button>
          <span className="text-meta text-fg-faint tabular-nums">
            {seats.length} of {max}
          </span>
        </div>
        {error && (
          <div className="pb-4">
            <DialogAlert message={error} wrap />
          </div>
        )}
      </div>

      <DialogFooter>
        {overridden && (
          <Button
            type="button"
            variant="ghost"
            size="dialog"
            className="-ml-2.5 text-fg-muted hover:text-danger"
            onClick={onReset}
          >
            {resetLabel}
          </Button>
        )}
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="dialog" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="dialog"
          disabled={error !== null}
          onClick={() => onSave(seats)}
        >
          Save
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}
