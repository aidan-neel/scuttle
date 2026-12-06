import {
  Copy as CopyIcon,
  TrashTwo as TrashTwoIcon,
  Download as DownloadIcon,
  Check as CheckIcon,
} from "@mynaui/icons-react";
import type { DesignArtboard, DesignJsxFormat } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { downloadArtboardPng } from "./designActions.ts";

export const TAB =
  "relative h-6 flex-1 cursor-pointer whitespace-nowrap rounded-chip px-2 text-label font-medium text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:text-fg-secondary focus-visible:shadow-focus data-active:text-fg";

const COPY_LABEL = { idle: "Copy", copied: "Copied", failed: "Copy failed" } as const;

type JsxState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly code: string };

export function JsxPanel({ artboard }: { readonly artboard: DesignArtboard }) {
  const [format, setFormat] = useState<DesignJsxFormat>("tailwind");
  const [state, setState] = useState<JsxState>({ kind: "loading" });
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    getPlatformApi()
      .then((api) => api.getDesignJsx(artboard.id, { format }))
      .then((result) => !cancelled && setState({ kind: "ready", code: result.code }))
      .catch(() => !cancelled && setState({ kind: "error" }));
    return () => {
      cancelled = true;
    };
  }, [artboard.id, artboard.updatedAt, format]);

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    window.setTimeout(() => setCopyState("idle"), 1500);
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <div
          role="radiogroup"
          aria-label="JSX format"
          className="flex flex-1 gap-0.5 rounded-control bg-panel p-0.5 shadow-[inset_0_0_0_1px_var(--color-edge)]"
        >
          {(["tailwind", "inline-styles"] as const).map((option) => (
            <button
              key={option}
              type="button"
              tabIndex={0}
              role="radio"
              aria-checked={format === option}
              onClick={() => setFormat(option)}
              data-active={format === option ? "" : undefined}
              className={TAB}
            >
              {option === "tailwind" ? "Tailwind" : "Inline"}
            </button>
          ))}
        </div>
        <Button
          variant="secondary"
          size="md"
          aria-label={copyState === "idle" ? "Copy JSX" : COPY_LABEL[copyState]}
          disabled={state.kind !== "ready"}
          onClick={() => state.kind === "ready" && void copy(state.code)}
        >
          <Icon icon={copyState === "copied" ? CheckIcon : CopyIcon} />
          {COPY_LABEL[copyState]}
        </Button>
      </div>
      {state.kind === "error" ? (
        <p role="alert" className="rounded-row bg-canvas p-3 text-meta text-danger">
          Couldn't generate JSX for this artboard. Check its HTML, then switch tabs to retry.
        </p>
      ) : (
        <Skeleton loading={state.kind === "loading"} label="Generating JSX">
          <pre className="max-h-96 overflow-auto rounded-row bg-canvas p-2.5 font-mono text-[0.75rem] leading-[1.15rem] text-fg-secondary shadow-[inset_0_0_0_1px_var(--color-edge)]">
            {state.kind === "loading" && <span skullet-own="" hidden />}
            <code>
              {state.kind === "ready"
                ? state.code
                : `export function Artboard() {\n  return (\n    <section className="flex flex-col gap-3 p-6">\n      <h1 className="text-lg font-medium">Heading</h1>\n    </section>\n  );\n}`}
            </code>
          </pre>
        </Skeleton>
      )}
    </div>
  );
}

type ExportState =
  | { readonly kind: "idle" }
  | { readonly kind: "pending" }
  | { readonly kind: "done"; readonly message: string }
  | { readonly kind: "failed" };

export function ExportPanel({
  artboard,
  onDelete,
}: {
  readonly artboard: DesignArtboard;
  readonly onDelete: () => Promise<void>;
}) {
  const [exportState, setExportState] = useState<ExportState>({ kind: "idle" });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const pending = exportState.kind === "pending";

  const exportPng = async () => {
    setExportState({ kind: "pending" });
    try {
      const exported = await downloadArtboardPng(artboard);
      setExportState({
        kind: "done",
        message:
          exported.filePath === null
            ? `Downloaded ${exported.width * exported.scale}×${exported.height * exported.scale} PNG`
            : `Saved to ${exported.filePath}`,
      });
    } catch {
      setExportState({ kind: "failed" });
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-meta leading-5 text-fg-muted">
        Renders {artboard.name} at {artboard.width * 2}px wide on the server, with your tokens.
      </p>
      <Button variant="primary" size="lg" disabled={pending} onClick={() => void exportPng()}>
        {pending ? (
          <DotSpinner variant="working" label="Exporting" />
        ) : (
          <Icon icon={DownloadIcon} />
        )}
        Export 2x PNG
      </Button>
      {exportState.kind === "done" && (
        <p className="text-meta break-all text-fg-secondary">{exportState.message}</p>
      )}
      {exportState.kind === "failed" && (
        <p role="alert" className="text-meta text-danger">
          Export failed. Check that the server can render this artboard, then try again.
        </p>
      )}
      <div className="mt-2 border-t border-line pt-3">
        <Button variant="destructive" size="md" onClick={() => setConfirmOpen(true)}>
          <Icon icon={TrashTwoIcon} />
          Delete artboard
        </Button>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Delete artboard?"
        description={`“${artboard.name}” will be removed from this page. This can't be undone.`}
        confirmLabel="Delete artboard"
        onConfirm={onDelete}
      />
    </div>
  );
}
