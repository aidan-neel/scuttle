import { Dialog } from "@base-ui/react/dialog";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { type ReactNode, type RefObject, useState } from "react";
import {
  DialogAlert,
  DialogCloseButton,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { setCloudStatus } from "@/lib/cloudAccount.ts";
import { DialogSubmitFooter, type SubmitPhase } from "./DialogSubmitFooter.tsx";

const SAVED_HOLD_MS = 650;

export interface AccountFormDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description: string;
  readonly submitLabel: string;
  readonly failureText: string;
  readonly initialFocus: RefObject<HTMLInputElement | null>;
  /** Resolves to the new status, or null when a field failed validation and nothing was sent. */
  readonly onSubmit: () => Promise<CloudStatus | null>;
  readonly onReset: () => void;
  readonly children: ReactNode;
}

export function AccountFormDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  failureText,
  initialFocus,
  onSubmit,
  onReset,
  children,
}: AccountFormDialogProps) {
  const [phase, setPhase] = useState<SubmitPhase>("idle");
  const [serverError, setServerError] = useState<string | null>(null);

  const requestOpenChange = (next: boolean) => {
    if (!next && phase === "working") return;
    onOpenChange(next);
  };

  const submit = async () => {
    if (phase !== "idle") return;
    setServerError(null);
    setPhase("working");
    try {
      const status = await onSubmit();
      if (status === null) {
        setPhase("idle");
        return;
      }
      setCloudStatus(status);
      setPhase("done");
      setTimeout(() => onOpenChange(false), SAVED_HOLD_MS);
    } catch (error) {
      setServerError(describeApiError(error, failureText));
      setPhase("idle");
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={requestOpenChange}
      initialFocus={initialFocus}
      onExitComplete={() => {
        setPhase("idle");
        setServerError(null);
        onReset();
      }}
      className="top-[max(1rem,14vh)] max-h-[calc(100dvh-2rem)] w-[min(25rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <form
        noValidate
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="space-y-1 px-5 pt-4 pr-12">
          <DialogTitle>{title}</DialogTitle>
          <Dialog.Description className="text-label leading-5 text-fg-muted">
            {description}
          </Dialog.Description>
        </div>
        <fieldset disabled={phase !== "idle"} className="min-w-0 space-y-4 px-5 pt-4 pb-5">
          {children}
          <AnimatePresence initial={false}>
            {serverError !== null && (
              <HeightReveal key="server-error">
                <DialogAlert message={serverError} wrap />
              </HeightReveal>
            )}
          </AnimatePresence>
        </fieldset>
        <DialogSubmitFooter
          phase={phase}
          label={submitLabel}
          workingLabel="Saving"
          doneLabel="Saved"
          onCancel={() => requestOpenChange(false)}
        />
      </form>
    </DialogShell>
  );
}
