import { useRef } from "react";
import {
  LensContents,
  PreviewHeader,
  SnippetContents,
} from "@/components/home/ComposerEmbedPreviewDialog.tsx";
import type { EmbedOf } from "@/components/home/composerEmbeds.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";

/** A read-only view of a pasted snippet or Lens capture from a sent message. */
export function SentSnippetDialog({
  embed,
  snippet,
  onClose,
  returnFocus,
}: {
  readonly embed?: EmbedOf<"snippet"> | EmbedOf<"lens"> | null;
  readonly snippet?: EmbedOf<"snippet"> | null;
  readonly onClose: () => void;
  readonly returnFocus: OpenerReturnFocus;
}) {
  const doneRef = useRef<HTMLButtonElement>(null);
  const active = embed ?? snippet ?? null;

  return (
    <DialogShell
      open={active !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      initialFocus={doneRef}
      popupRef={returnFocus.popupRef}
      finalFocus={returnFocus.finalFocus}
      className="inset-y-0 my-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(47.5rem,calc(100vw-2rem))]"
    >
      {active && (
        <>
          <PreviewHeader embed={active} />
          {active.kind === "lens" ? (
            <LensContents embed={active} />
          ) : (
            <SnippetContents snippet={active} />
          )}
          <footer className="flex h-12 shrink-0 items-center justify-end border-t border-dialog-line px-3">
            <Button ref={doneRef} type="button" variant="secondary" size="md" onClick={onClose}>
              Done
            </Button>
          </footer>
        </>
      )}
    </DialogShell>
  );
}
