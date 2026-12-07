import { Check as CheckIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogFooter } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export type SubmitPhase = "idle" | "working" | "done";

/** Cancel plus a submit button that shows a spinner while working and a check once done. */
export function DialogSubmitFooter({
  phase,
  label,
  workingLabel,
  doneLabel,
  disabled = false,
  onCancel,
}: {
  readonly phase: SubmitPhase;
  readonly label: string;
  readonly workingLabel: string;
  readonly doneLabel: string;
  readonly disabled?: boolean;
  readonly onCancel: () => void;
}) {
  return (
    <DialogFooter>
      <div className="flex-1" />
      {phase !== "done" && (
        <Button
          type="button"
          variant="ghost"
          size="dialog"
          disabled={phase === "working"}
          onClick={onCancel}
        >
          Cancel
        </Button>
      )}
      <Button
        type="submit"
        variant="primary"
        size="dialog"
        disabled={phase !== "idle" || disabled}
        className={cn(
          "min-w-[6.5rem]",
          phase !== "idle" && "disabled:opacity-100 data-disabled:opacity-100",
        )}
      >
        {phase === "working" && <DotSpinner variant="working" label={workingLabel} />}
        {phase === "done" && <Icon icon={CheckIcon} strokeWidth={2.4} />}
        {phase === "done" ? doneLabel : label}
      </Button>
    </DialogFooter>
  );
}
