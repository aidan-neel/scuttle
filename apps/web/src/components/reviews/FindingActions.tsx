import type { ReviewFinding, UpdateFindingInput } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { useReviewStore, useReviewTask } from "./useReviews.ts";

const ACTION = "w-[5.75rem]";

export function FindingActions({ finding }: { readonly finding: ReviewFinding }) {
  const store = useReviewStore();
  const { pending, error, run } = useReviewTask();
  const [reason, setReason] = useState<string | null>(null);

  const update = (name: string, input: UpdateFindingInput) =>
    run(name, "Could not update this finding.", () =>
      store.updateFinding(finding.reviewId, finding.id, input),
    );

  const dismiss = async () => {
    const dismissReason = reason?.trim() ?? "";
    const saved = await update("dismiss", {
      state: "dismissed",
      ...(dismissReason.length === 0 ? {} : { dismissReason }),
    });
    if (saved) setReason(null);
  };

  const label = (name: string, text: string) =>
    pending === name ? <DotSpinner variant="working" label="Saving" /> : text;

  return (
    <div className="flex flex-col gap-2">
      {finding.state !== "open" ? (
        <div className="flex">
          <Button
            morphWidth={false}
            className={ACTION}
            disabled={pending !== null}
            onClick={() => void update("reopen", { state: "open" })}
          >
            {label("reopen", "Reopen")}
          </Button>
        </div>
      ) : reason === null ? (
        <div className="flex gap-2">
          <Button
            morphWidth={false}
            className={ACTION}
            disabled={pending !== null}
            onClick={() => void update("fix", { state: "fixed" })}
          >
            {label("fix", "Mark fixed")}
          </Button>
          <Button
            morphWidth={false}
            className={ACTION}
            disabled={pending !== null}
            onClick={() => setReason("")}
          >
            Dismiss
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void dismiss();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            setReason(null);
          }}
        >
          <input
            type="text"
            autoFocus
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Reason (optional)"
            aria-label="Reason for dismissing"
            autoComplete="off"
            className="h-7 min-w-40 flex-1 rounded-control bg-fg/7 shadow-raised px-2.5 text-label text-fg outline-none placeholder:text-fg-faint focus:shadow-focus"
          />
          <Button type="submit" morphWidth={false} className={ACTION} disabled={pending !== null}>
            {label("dismiss", "Dismiss")}
          </Button>
          <Button variant="ghost" disabled={pending !== null} onClick={() => setReason(null)}>
            Cancel
          </Button>
        </form>
      )}
      {error !== null && (
        <p role="alert" className="text-label text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
