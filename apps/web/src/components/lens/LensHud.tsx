import { Focus as FocusIcon, X as XIcon } from "@mynaui/icons-react";
import { Icon } from "@/components/ui/Icon.tsx";

export function LensHud({
  label,
  targetThreadId,
  targetThreadTitle,
  boxCount,
  submitting,
  submitError,
  onSubmit,
  onCancel,
}: {
  readonly label: string;
  readonly targetThreadId: string | null;
  readonly targetThreadTitle: string | null;
  readonly boxCount: number;
  readonly submitting: boolean;
  readonly submitError: string | null;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  const thread = targetThreadTitle ?? "Open thread";
  const count = boxCount === 1 ? "1 box" : `${boxCount} boxes`;

  return (
    <>
      <div
        data-testid="lens-hud"
        className="fixed bottom-5 left-1/2 z-30 flex h-[40px] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-[12px] border border-white/16 bg-[#1c1c1e]/84 px-2 text-[12px] whitespace-nowrap text-white shadow-[0_18px_48px_rgba(0,0,0,0.54),inset_0_0.5px_0_rgba(255,255,255,0.18)] backdrop-blur-2xl"
      >
        <button
          type="button"
          tabIndex={0}
          aria-label="Close Lens"
          className="grid size-7 shrink-0 place-items-center rounded-[7px] text-white/60 transition-colors hover:bg-white/10 hover:text-white"
          onClick={onCancel}
        >
          <Icon icon={XIcon} className="size-3.5" />
        </button>
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-white/12" />
        <Icon icon={FocusIcon} className="size-3.5 shrink-0 text-white/55" />
        <span className="sr-only">Lens</span>
        <span className="max-w-[240px] truncate text-white/88" title={label}>
          {label}
        </span>
        {targetThreadId === null ? (
          <span data-testid="lens-no-thread" className="shrink-0 text-amber-300/90">
            No open thread
            <span className="hidden sm:inline"> — open a thread in Scuttle first</span>
          </span>
        ) : (
          <span className="flex max-w-[240px] min-w-0 items-center gap-2 text-white/55">
            <span aria-hidden="true">→</span>
            <span className="truncate" title={thread}>
              {thread}
            </span>
          </span>
        )}
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-white/12" />
        <span className="hidden shrink-0 text-[11.5px] text-white/48 tabular-nums sm:inline">
          {boxCount === 0 ? "Drag to box" : count}
        </span>
        <button
          type="button"
          tabIndex={0}
          disabled={targetThreadId === null || submitting}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] bg-white/15 px-2.5 text-[12px] font-medium text-white transition-colors enabled:hover:bg-white/24 disabled:opacity-35"
          onClick={onSubmit}
        >
          {submitting ? "Sending…" : "Send"}
          {!submitting && (
            <span aria-hidden="true" className="text-white/55">
              ↵
            </span>
          )}
        </button>
      </div>

      {submitError !== null && (
        <div
          role="alert"
          className="fixed bottom-16 left-1/2 z-30 w-max max-w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 rounded-[10px] border border-red-300/30 bg-[#1c1c1e]/84 px-3 py-2 text-label wrap-anywhere text-red-200 shadow-xl backdrop-blur-2xl"
        >
          {submitError}
        </div>
      )}
    </>
  );
}
