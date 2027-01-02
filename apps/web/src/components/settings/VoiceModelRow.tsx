import { Download as DownloadIcon, Trash as TrashIcon } from "@mynaui/icons-react";
import type { SpeechModelInfo } from "@scuttle/contracts";
import type { SpeechRecommendationRole } from "@scuttle/shared/speech";
import { ModelProgress } from "@/components/speech/ModelProgress.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { formatModelSize, summarizeLanguages } from "@/speech/modelFormat.ts";
import { isBusyModel } from "@/speech/useSpeechModels.ts";

const ROLE_LABEL: Record<SpeechRecommendationRole, string> = {
  recommended: "Recommended",
  faster: "Faster",
  accurate: "More accurate",
};

function Badge({
  children,
  tone = "muted",
}: {
  readonly children: string;
  readonly tone?: "muted" | "primary" | "success";
}) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-chip px-1.5 py-px text-meta",
        tone === "primary" && "bg-primary/12 text-input",
        tone === "success" && "bg-success/12 text-success",
        tone === "muted" && "bg-fg/6 text-fg-secondary",
      )}
    >
      {children}
    </span>
  );
}

interface ModelRowActions {
  readonly download: (modelId: string) => void;
  readonly cancel: (modelId: string) => void;
  readonly select: (modelId: string) => void;
  readonly remove: (modelId: string) => void;
}

export function VoiceModelRow({
  model,
  role,
  actions,
}: {
  readonly model: SpeechModelInfo;
  readonly role: SpeechRecommendationRole | undefined;
  readonly actions: ModelRowActions;
}) {
  const busy = isBusyModel(model);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-body text-fg" title={model.description}>
            {model.name}
          </span>
          {role !== undefined && (
            <span
              className="truncate text-meta text-fg-muted"
              title={summarizeLanguages(model.languages)}
            >
              {formatModelSize(model.size)}
            </span>
          )}
          {role !== undefined && (
            <Badge tone={role === "recommended" ? "primary" : "muted"}>{ROLE_LABEL[role]}</Badge>
          )}
          {model.active && <Badge tone="success">In use</Badge>}
        </div>
        {busy && (
          <div className="mt-2 flex items-center gap-2">
            <ModelProgress model={model} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {model.state === "downloadable" && (
          <Button
            variant="secondary"
            className="h-8 rounded-control bg-fg/7 px-3 text-label shadow-none"
            size="sm"
            onClick={() => actions.download(model.id)}
          >
            <Icon icon={DownloadIcon} />
            Download
          </Button>
        )}
        {busy && (
          <Button variant="ghost" size="sm" onClick={() => actions.cancel(model.id)}>
            Cancel
          </Button>
        )}
        {model.state === "installed" && (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${model.name}`}
              onClick={() => actions.remove(model.id)}
            >
              <Icon icon={TrashIcon} />
            </Button>
            {!model.active && (
              <Button
                variant="secondary"
                className="h-8 rounded-control bg-fg/7 px-3 text-label shadow-none"
                size="sm"
                onClick={() => actions.select(model.id)}
              >
                Use model
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
