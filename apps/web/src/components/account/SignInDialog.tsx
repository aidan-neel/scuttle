import { Dialog } from "@base-ui/react/dialog";
import { useRef } from "react";
import {
  DialogBody,
  DialogCloseButton,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { AuthPanel } from "./AuthPanel.tsx";

export function SignInDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const emailRef = useRef<HTMLInputElement>(null);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      initialFocus={emailRef}
      className="top-[max(1rem,12vh)] max-h-[calc(100dvh-2rem)] w-[min(24rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <DialogBody>
        <div className="space-y-5 px-5 pt-5 pb-5">
          <div className="space-y-1 pr-6">
            <DialogTitle>Sync your environments</DialogTitle>
            <Dialog.Description className="text-label leading-5 text-fg-muted">
              Sign in to Scuttle Cloud to link machines and keep settings in step across devices.
            </Dialog.Description>
          </div>
          <AuthPanel emailRef={emailRef} onSignedIn={() => onOpenChange(false)} />
        </div>
      </DialogBody>
    </DialogShell>
  );
}
