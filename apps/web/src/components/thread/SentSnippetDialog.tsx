import { useRef } from "react";
import { PreviewHeader, SnippetContents } from "@/components/home/ComposerEmbedPreviewDialog.tsx";
import type { EmbedOf } from "@/components/home/composerEmbeds.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";

/** A read-only view of text pasted into a sent message. */
export function SentSnippetDialog({
  snippet,
  onClose,
  returnFocus,
}: {
  readonly snippet: EmbedOf<"snippet"> | null;
  readonly onClose: () => void;
  readonly returnFocus: OpenerReturnFocus;
}) {
  const doneRef = useRef<HTMLButtonElement>(null);

  return (
    <DialogShell
      open={snippet !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      initialFocus={doneRef}
      popupRef={returnFocus.popupRef}
      finalFocus={returnFocus.finalFocus}
      className="inset-y-0 my-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(47.5rem,calc(100vw-2rem))]"
    >
      {snippet && (
        <>
          <PreviewHeader embed={snippet} />
          <SnippetContents snippet={snippet} />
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
