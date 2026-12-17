import { Dialog } from "@base-ui/react/dialog";
import {
  Aperture as ApertureIcon,
  Check as CheckIcon,
  Copy as CopyIcon,
  Download as DownloadIcon,
  X as XIcon,
  Image as ImageIcon,
  TextAlignLeft as TextAlignLeftIcon,
} from "@mynaui/icons-react";
import { lensFullContext, parseLensPromptNotes } from "@scuttle/shared/lens";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useEmbedImageSrc } from "@/components/thread/useAttachmentSrc.ts";
import { useEditorReturnFocus } from "@/lib/editorReturnFocus.ts";
import { copyImageToClipboard, saveImage } from "@/lib/imageActions.ts";
import { type EmbedOf, formatByteSize } from "./composerEmbeds.ts";

export type PreviewableEmbed = EmbedOf<"image"> | EmbedOf<"snippet"> | EmbedOf<"lens">;

interface ComposerEmbedPreviewDialogProps {
  readonly embed: PreviewableEmbed | null;
  readonly returnFocusRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onRemove: () => void;
  readonly onMoveToInput: () => void;
}

const describe = (embed: PreviewableEmbed) => {
  if (embed.kind === "image") {
    return [embed.mimeType, formatByteSize(embed.sizeBytes)].filter(Boolean).join(" · ");
  }
  if (embed.kind === "lens") {
    const notes =
      embed.noteCount > 0
        ? `${embed.noteCount} ${embed.noteCount === 1 ? "annotation" : "annotations"}`
        : "Screen capture";
    return [notes, embed.sizeBytes > 0 ? formatByteSize(embed.sizeBytes) : null]
      .filter(Boolean)
      .join(" · ");
  }
  return `${embed.lineCount} ${embed.lineCount === 1 ? "line" : "lines"} · ${formatByteSize(
    new Blob([embed.content]).size,
  )}`;
};

type ImageActionState =
  | { readonly kind: "busy"; readonly action: "copy" | "save" }
  | { readonly kind: "done"; readonly action: "copy" | "save"; readonly message: string }
  | { readonly kind: "failed"; readonly action: "copy" | "save"; readonly message: string };

function ImagePreview({
  name,
  src,
  onError,
}: {
  readonly name: string;
  readonly src: string | undefined;
  readonly onError: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-auto items-center justify-center overflow-hidden bg-black/20 p-4">
      {src ? (
        <img
          src={src}
          alt={name}
          onError={onError}
          className="max-h-[min(68dvh,45rem,calc(100dvh-10rem))] max-w-full rounded-row object-contain"
        />
      ) : (
        <p className="py-10 text-label text-fg-muted">No preview available.</p>
      )}
    </div>
  );
}

export function PreviewHeader({
  embed,
  actions,
}: {
  readonly embed: PreviewableEmbed;
  readonly actions?: ReactNode;
}) {
  const icon =
    embed.kind === "image" ? ImageIcon : embed.kind === "lens" ? ApertureIcon : TextAlignLeftIcon;
  const title =
    embed.kind === "image"
      ? embed.name
      : embed.kind === "lens"
        ? lensFullContext(embed.appName, embed.windowTitle)
        : embed.label;

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-dialog-line pr-1.5 pl-4">
      <Icon icon={icon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <Dialog.Title className="min-w-0 truncate text-label font-medium text-fg">
        {title}
      </Dialog.Title>
      <Dialog.Description className="shrink-0 truncate text-meta text-fg-muted tabular-nums">
        {describe(embed)}
      </Dialog.Description>
      <span className="flex-1" />
      {actions}
      <Dialog.Close
        aria-label="Close preview"
        render={<Button type="button" variant="ghost" size="icon" />}
      >
        <Icon icon={XIcon} />
      </Dialog.Close>
    </header>
  );
}

export function LensContents({ embed }: { readonly embed: EmbedOf<"lens"> }) {
  const { src, onError } = useEmbedImageSrc(embed);
  const notes = parseLensPromptNotes(embed.prompt);

  return (
    <div className="flex min-h-0 flex-auto flex-col overflow-hidden">
      <ImagePreview name={embed.attachment.name} src={src} onError={onError} />
      {notes.length > 0 && (
        <ol className="max-h-48 shrink-0 space-y-1.5 overflow-auto border-t border-dialog-line bg-surface/60 px-4 py-3 text-label text-fg-secondary">
          {notes.map((note) => (
            <li key={`${note.index}:${note.text}`} className="flex items-start gap-2">
              <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-[#3ec9a7]/18 font-mono text-[0.6875rem] font-medium text-[#3ec9a7]">
                {note.index}
              </span>
              <span className="min-w-0 flex-1 leading-5 break-words">{note.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function SnippetContents({ snippet }: { readonly snippet: EmbedOf<"snippet"> }) {
  return (
    <pre
      data-dialog-select-all=""
      tabIndex={0}
      aria-label={`${snippet.label} contents`}
      className="max-h-[min(60dvh,35rem)] min-h-0 flex-auto overflow-auto bg-black/20 px-4 py-3 font-mono text-meta leading-[1.65] whitespace-pre text-fg-secondary outline-none focus-visible:shadow-[inset_0_0_0_2px_rgb(235_235_236/42%)]"
    >
      {snippet.content}
    </pre>
  );
}

function PreviewFooter({
  embed,
  primaryRef,
  onClose,
  onRemove,
  onMoveToInput,
}: {
  readonly embed: PreviewableEmbed;
  readonly primaryRef: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
  readonly onRemove: () => void;
  readonly onMoveToInput: () => void;
}) {
  return (
    <footer className="flex h-12 shrink-0 items-center justify-end gap-2 border-t border-dialog-line px-3">
      <Button
        type="button"
        variant="ghost"
        size="md"
        onClick={() => {
          onRemove();
          onClose();
        }}
      >
        Remove
      </Button>
      {embed.kind === "snippet" ? (
        <Button
          ref={primaryRef}
          type="button"
          variant="primary"
          size="md"
          onClick={() => {
            onMoveToInput();
            onClose();
          }}
        >
          Move to input
        </Button>
      ) : (
        <Button ref={primaryRef} type="button" variant="secondary" size="md" onClick={onClose}>
          Done
        </Button>
      )}
    </footer>
  );
}

function ImagePreviewCard({
  embed,
  primaryRef,
  onClose,
  onRemove,
  onMoveToInput,
}: {
  readonly embed: EmbedOf<"image">;
  readonly primaryRef: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
  readonly onRemove: () => void;
  readonly onMoveToInput: () => void;
}) {
  const { src, onError } = useEmbedImageSrc(embed);
  const [action, setAction] = useState<ImageActionState | null>(null);
  const busy = action?.kind === "busy" ? action.action : null;

  const copy = async () => {
    if (src === undefined || busy !== null) return;
    setAction({ kind: "busy", action: "copy" });
    try {
      await copyImageToClipboard(src);
      setAction({ kind: "done", action: "copy", message: "Copied" });
    } catch (error) {
      setAction({
        kind: "failed",
        action: "copy",
        message: error instanceof Error ? error.message : "The image could not be copied.",
      });
    }
  };

  const save = async () => {
    if (src === undefined || busy !== null) return;
    setAction({ kind: "busy", action: "save" });
    try {
      const result = await saveImage(src, embed.name);
      setAction({
        kind: "done",
        action: "save",
        message:
          result.kind === "saved"
            ? "Saved to Downloads"
            : result.kind === "opened-externally"
              ? "Opened in browser"
              : "Saved",
      });
    } catch (error) {
      setAction({
        kind: "failed",
        action: "save",
        message: error instanceof Error ? error.message : "The image could not be saved.",
      });
    }
  };

  const actions =
    src === undefined ? undefined : (
      <>
        {action?.kind === "done" && (
          <span role="status" className="shrink-0 text-meta text-fg-muted">
            {action.message}
          </span>
        )}
        {action?.kind === "failed" && (
          <span
            role="status"
            title={action.message}
            className="min-w-0 truncate text-meta text-fg-muted"
          >
            {action.action === "copy"
              ? `Couldn't copy: ${action.message}`
              : `Couldn't save: ${action.message}`}
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Copy image"
          title="Copy image"
          aria-busy={busy === "copy" || undefined}
          onClick={() => void copy()}
        >
          <Icon icon={action?.kind === "done" && action.action === "copy" ? CheckIcon : CopyIcon} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Save image"
          title="Save image"
          aria-busy={busy === "save" || undefined}
          onClick={() => void save()}
        >
          <Icon
            icon={action?.kind === "done" && action.action === "save" ? CheckIcon : DownloadIcon}
          />
        </Button>
      </>
    );

  return (
    <>
      <PreviewHeader embed={embed} actions={actions} />
      <ImagePreview name={embed.name} src={src} onError={onError} />
      <PreviewFooter
        embed={embed}
        primaryRef={primaryRef}
        onClose={onClose}
        onRemove={onRemove}
        onMoveToInput={onMoveToInput}
      />
    </>
  );
}

function PreviewCard({
  embed,
  primaryRef,
  onClose,
  onRemove,
  onMoveToInput,
}: {
  readonly embed: PreviewableEmbed;
  readonly primaryRef: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
  readonly onRemove: () => void;
  readonly onMoveToInput: () => void;
}) {
  if (embed.kind === "image") {
    return (
      <ImagePreviewCard
        embed={embed}
        primaryRef={primaryRef}
        onClose={onClose}
        onRemove={onRemove}
        onMoveToInput={onMoveToInput}
      />
    );
  }

  if (embed.kind === "lens") {
    return (
      <>
        <PreviewHeader embed={embed} />
        <LensContents embed={embed} />
        <PreviewFooter
          embed={embed}
          primaryRef={primaryRef}
          onClose={onClose}
          onRemove={onRemove}
          onMoveToInput={onMoveToInput}
        />
      </>
    );
  }

  return (
    <>
      <PreviewHeader embed={embed} />
      <SnippetContents snippet={embed} />
      <PreviewFooter
        embed={embed}
        primaryRef={primaryRef}
        onClose={onClose}
        onRemove={onRemove}
        onMoveToInput={onMoveToInput}
      />
    </>
  );
}

export function ComposerEmbedPreviewDialog({
  embed,
  returnFocusRef,
  onClose,
  onRemove,
  onMoveToInput,
}: ComposerEmbedPreviewDialogProps) {
  const primaryRef = useRef<HTMLButtonElement>(null);
  const open = embed !== null;
  const returnFocus = useEditorReturnFocus(open, returnFocusRef);

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      initialFocus={primaryRef}
      popupRef={returnFocus.popupRef}
      finalFocus={returnFocus.finalFocus}
      className="inset-y-0 my-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(47.5rem,calc(100vw-2rem))]"
    >
      {embed && (
        <PreviewCard
          embed={embed}
          primaryRef={primaryRef}
          onClose={onClose}
          onRemove={onRemove}
          onMoveToInput={onMoveToInput}
        />
      )}
    </DialogShell>
  );
}
