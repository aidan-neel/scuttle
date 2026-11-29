import type { SpeechModelInfo } from "@scuttle/contracts";
import { downloadProgress, formatModelSize } from "@/speech/modelFormat.ts";

export function ModelProgress({ model }: { readonly model: SpeechModelInfo }) {
  const progress = downloadProgress(model);
  const verifying = model.state === "verifying";
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5">
      <div
        role="progressbar"
        aria-label={`Downloading ${model.name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        className="h-1 min-w-16 flex-1 overflow-hidden rounded-full bg-fg/10"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
          style={{ width: `${verifying ? 100 : Math.round(progress * 100)}%` }}
        />
      </div>
      <span className="shrink-0 font-mono text-meta text-fg-muted tabular-nums">
        {verifying
          ? "Verifying…"
          : `${formatModelSize(model.downloaded ?? 0)} / ${formatModelSize(model.size)}`}
      </span>
    </div>
  );
}
