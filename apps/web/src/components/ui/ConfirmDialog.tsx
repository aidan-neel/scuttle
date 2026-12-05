import { Dialog } from "@base-ui/react/dialog";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";

interface ConfirmDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly tone?: "danger" | "primary";
  readonly busy?: boolean;
  readonly onConfirm: () => Promise<void> | void;
  readonly returnFocus?: OpenerReturnFocus;
  readonly children?: ReactNode;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "danger",
  busy = false,
  onConfirm,
  returnFocus,
  children,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const working = busy || pending;

  const requestOpenChange = (next: boolean) => {
    if (working && !next) return;
    onOpenChange(next);
  };

  const confirm = async () => {
    if (working) return;
    setPending(true);
    setFailed(false);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      setFailed(true);
    }
    setPending(false);
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={requestOpenChange}
      onExitComplete={() => setFailed(false)}
      initialFocus={tone === "danger" ? cancelRef : confirmRef}
      {...(returnFocus
        ? { popupRef: returnFocus.popupRef, finalFocus: returnFocus.finalFocus }
        : {})}
      className="top-[22vh] w-[min(25.625rem,calc(100vw-2rem))]"
    >
      <div className="flex flex-col gap-2 px-5 pt-5 pb-1">
        <DialogTitle>{title}</DialogTitle>
        <Dialog.Description className="text-label leading-5 text-fg-muted">
          {description}
        </Dialog.Description>
        {children}
      </div>
      <div className="flex items-center gap-2 py-4 pr-4 pl-5">
        <div className="min-w-0 flex-1">
          {failed && <DialogAlert message="Something went wrong." />}
        </div>
        <Button
          ref={cancelRef}
          type="button"
          variant="ghost"
          size="dialog"
          disabled={working}
          onClick={() => requestOpenChange(false)}
        >
          {cancelLabel}
        </Button>
        <Button
          ref={confirmRef}
          type="button"
          variant={tone === "danger" ? "destructive" : "primary"}
          size="dialog"
          disabled={working}
          onClick={() => void confirm()}
          className="font-medium"
        >
          {working && <DotSpinner variant="working" label="Working" />}
          {confirmLabel}
        </Button>
      </div>
    </DialogShell>
  );
}
