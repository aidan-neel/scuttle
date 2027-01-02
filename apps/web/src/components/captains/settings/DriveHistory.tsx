import type { CaptainFacet } from "@scuttle/contracts";
import type { DriveRevisionId } from "@scuttle/shared/ids";
import { UserCircle as UserCircleIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { CaptainMark } from "./CaptainMark.tsx";
import { type DriveHistoryEntry, formatRevisionTime } from "./driveModel.ts";

const SHORT_HASH = 7;

interface DriveHistoryProps {
  readonly id: string;
  readonly captain: Pick<CaptainFacet, "name" | "avatar">;
  readonly revisions: ReadonlyArray<DriveHistoryEntry>;
  readonly selectedId: DriveRevisionId | null;
  readonly restoring: boolean;
  /** Whether the rail shows as a panel over the editor when the pane is narrow. */
  readonly openWhenNarrow: boolean;
  readonly onSelect: (id: DriveRevisionId) => void;
  readonly onRestore: (id: DriveRevisionId) => void;
}

export function DriveHistory({
  id,
  captain,
  revisions,
  selectedId,
  restoring,
  openWhenNarrow,
  onSelect,
  onRestore,
}: DriveHistoryProps) {
  return (
    <aside
      id={id}
      aria-label="History"
      className={cn(
        "flex w-60 shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain pr-2.5 pb-2.5 pl-1",
        "@max-[46rem]/pane:absolute @max-[46rem]/pane:top-0 @max-[46rem]/pane:right-2 @max-[46rem]/pane:bottom-3 @max-[46rem]/pane:z-10 @max-[46rem]/pane:rounded-card @max-[46rem]/pane:border @max-[46rem]/pane:border-edge @max-[46rem]/pane:bg-menu @max-[46rem]/pane:pl-2.5 @max-[46rem]/pane:shadow-popover",
        openWhenNarrow ? "@max-[46rem]/pane:animate-popover-in" : "@max-[46rem]/pane:hidden",
      )}
    >
      <h3 className="flex h-9 shrink-0 items-center px-2.5 text-label font-semibold text-fg">
        History
      </h3>
      {revisions.length === 0 && (
        <p className="px-2.5 py-1 text-label text-fg-muted">No versions yet</p>
      )}
      {revisions.map((revision, index) => {
        const selected = revision.id === selectedId;
        return (
          <div
            key={revision.id}
            className={cn(
              "group relative flex shrink-0 flex-col gap-[0.1875rem] rounded-option px-2.5 pt-2 pb-2.25 transition-colors duration-(--dur-hover) ease-hover",
              selected ? "bg-selected" : "hover:bg-(--wash)",
            )}
          >
            <RevisionTitle revision={revision} captain={captain} />
            {revision.author !== undefined && (
              <p className="line-clamp-2 text-label text-fg-secondary">{revision.message}</p>
            )}
            <div className="flex h-6 items-center justify-between">
              <span className="font-mono text-micro text-fg-faint">
                {revision.id.slice(0, SHORT_HASH)}
              </span>
              {selected && index > 0 && (
                <Button
                  size="sm"
                  disabled={restoring}
                  onClick={() => onRestore(revision.id)}
                  className="z-10 px-2 font-medium"
                >
                  Restore
                </Button>
              )}
            </div>
            <button
              type="button"
              tabIndex={0}
              aria-pressed={selected}
              aria-label={`${revision.message}, ${formatRevisionTime(revision.timestamp)}`}
              onClick={() => onSelect(revision.id)}
              className="absolute inset-0 cursor-pointer rounded-option outline-none focus-visible:shadow-focus"
            />
          </div>
        );
      })}
    </aside>
  );
}

function RevisionTitle({
  revision,
  captain,
}: {
  readonly revision: DriveHistoryEntry;
  readonly captain: Pick<CaptainFacet, "name" | "avatar">;
}) {
  return (
    <div className="flex items-center gap-[0.4375rem]">
      {revision.author === "captain" && <CaptainMark avatar={captain.avatar} size="history" />}
      {revision.author === "you" && (
        <Icon icon={UserCircleIcon} className="size-4 shrink-0 text-fg-secondary" />
      )}
      <span className="min-w-0 flex-1 truncate text-label font-semibold text-fg">
        {revision.author === undefined
          ? revision.message
          : revision.author === "you"
            ? "You"
            : captain.name}
      </span>
      <time dateTime={revision.timestamp} className="shrink-0 text-meta text-fg-faint">
        {formatRevisionTime(revision.timestamp)}
      </time>
    </div>
  );
}
