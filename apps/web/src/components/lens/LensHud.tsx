import { Send as SendIcon, X as XIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

const ORANGE = "#f97316";
const ORANGE_INK = "#09090b";

export function LensHud({
  label,
  targetThreadId,
  targetThreadTitle,
  submitting,
  submitError,
  onSubmit,
  onCancel,
}: {
  readonly label: string;
  readonly targetThreadId: string | null;
  readonly targetThreadTitle: string | null;
  readonly submitting: boolean;
  readonly submitError: string | null;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  const canSend = targetThreadId !== null && !submitting;

  return (
    <>
      <div
        data-testid="lens-hud"
        className="fixed top-4 left-1/2 z-30 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-full border border-white/10 bg-[#111113]/94 px-3 py-1.5 text-label text-white shadow-[0_16px_50px_-10px_rgba(0,0,0,0.8)] backdrop-blur"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[11px] font-semibold leading-none"
            style={{ backgroundColor: ORANGE, color: ORANGE_INK }}
          >
            Lens
          </span>
          <span className="max-w-[240px] truncate text-white/80">{label}</span>
        </span>
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-white/12" />
        {targetThreadId === null ? (
          <span
            data-testid="lens-no-thread"
            className="shrink-0 rounded-full bg-amber-400/15 px-2 py-0.5 text-meta font-medium text-amber-300"
          >
            No open thread — open a thread in Scuttle first
          </span>
        ) : (
          <span className="flex max-w-[240px] min-w-0 items-center gap-1 truncate text-white/65">
            <span aria-hidden="true">→</span>
            <span className="truncate">{targetThreadTitle ?? "Open thread"}</span>
          </span>
        )}
        <span className="hidden shrink-0 items-center text-meta text-white/40 lg:inline-flex">
          Drag to box · Enter to send · Esc to cancel
        </span>
        <Button
          type="button"
          variant="primary"
          size="sm"
          className="shrink-0"
          disabled={!canSend}
          onClick={onSubmit}
        >
          <Icon icon={SendIcon} className="size-3.5" />
          {submitting ? "Sending…" : "Send"}
        </Button>
        <button
          type="button"
          tabIndex={0}
          aria-label="Close Lens"
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-white/55 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:shadow-focus"
          onClick={onCancel}
        >
          <Icon icon={XIcon} className="size-3.5" />
        </button>
      </div>

      {submitError !== null && (
        <div
          role="alert"
          className="fixed top-16 left-1/2 z-30 max-w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 rounded-card border border-danger/35 bg-[#1b1113]/95 px-3 py-2 text-label text-red-200 shadow-xl"
        >
          {submitError}
        </div>
      )}
    </>
  );
}
