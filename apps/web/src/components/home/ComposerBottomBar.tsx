import type {
  ModelSelection,
  ProviderSnapshot,
  QueuedTurn,
  SendTurnResult,
  ThreadRuntime,
} from "@scuttle/contracts";
import type { ReactNode } from "react";
import type { ActiveTurnDispatch } from "@/components/settings/preferences.ts";
import { cn } from "@/lib/utils";
import {
  type ComposerProjectControl,
  ProjectPicker,
  TRAY_ICON_CHIP,
  TRAY_YIELDS_NEXT,
} from "./ComposerContextBar.tsx";
import { ComposerContextPopover } from "./ComposerContextPopover.tsx";
import { ComposerQuotaChip } from "./ComposerQuotaChip.tsx";
import { ComposerTrayLocation } from "./ComposerTrayLocation.tsx";
import type { ComposerContextUsage } from "./contextUsage.ts";
import type { ComposerDraft } from "./composerSerialize.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";

export type ActiveDispatchMode = ActiveTurnDispatch;

export interface ComposerDraftPayload extends ComposerDraft {
  readonly mode?: ActiveDispatchMode | undefined;
}

export type ComposerSubmitOutcome =
  | { readonly kind: "started" | "steered" | "edited" }
  | { readonly kind: "queued"; readonly position: number }
  | { readonly kind: "failed" };

export const flipDispatchMode = (mode: ActiveDispatchMode): ActiveDispatchMode =>
  mode === "steer" ? "queue" : "steer";

export const resolveSendMode = (
  running: boolean,
  active: ActiveDispatchMode,
  flip: boolean,
): ActiveDispatchMode | undefined => {
  if (!running) return undefined;
  return flip ? flipDispatchMode(active) : active;
};

export const isQueueShortcut = (event: {
  readonly key: string;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}): boolean => event.key === "Enter" && event.altKey && !event.shiftKey;

export const toSubmitOutcome = (
  result: SendTurnResult,
  queuedBefore: ReadonlyArray<QueuedTurn>,
): ComposerSubmitOutcome => {
  if (result.kind !== "queued") return { kind: result.kind };
  const item = result.queuedTurn;
  const ahead = queuedBefore.filter((q) => q.id !== item.id && q.position < item.position);
  return { kind: "queued", position: ahead.length + 1 };
};

export const queuedInsteadOfSteerNotice = (
  mode: ActiveDispatchMode | undefined,
  result: SendTurnResult,
): string | null =>
  mode === "steer" && result.kind === "queued"
    ? "Your message couldn't be steered right now, because the thread is moving machines or starting its next message. It's queued and runs next."
    : null;

export interface ComposerStatus {
  readonly runtime: ThreadRuntime;
  readonly branch?: string;
  readonly gitRepo?: boolean;
  readonly scratch?: boolean;
  readonly location?: ThreadLocationControl;
  readonly locationSlot?: ReactNode;
}

export const COMPOSER_SHELF = "mx-4 bg-panel";

// One truncating row; a tray too narrow for that wraps each group onto its own row.
const TRAY_GROUP =
  "contents @max-sm/tray:flex @max-sm/tray:min-w-0 @max-sm/tray:items-center @max-sm/tray:gap-0.5";

interface ComposerPlaceControlsProps {
  readonly project: ComposerProjectControl | undefined;
  readonly environment?: ReactNode;
  readonly status: ComposerStatus | undefined;
}

interface ComposerModelControlsProps {
  readonly contextUsage: ComposerContextUsage | undefined;
  readonly compacting?: boolean | undefined;
  readonly threadCompactAtTokens?: number | undefined;
  readonly onCompactAtChange?: ((tokens: number | null) => Promise<void> | void) | undefined;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly modelSelection: ModelSelection;
  readonly onModelSelectionChange: (selection: ModelSelection) => void;
}

/** Below a compact composer: where the work happens on the left, what runs it on the right. */
export function ComposerBottomBar({
  project,
  environment,
  status,
  ...model
}: ComposerPlaceControlsProps & ComposerModelControlsProps) {
  return (
    <div data-composer-tray="" className="@container/tray shrink-0 pt-1">
      <div className="flex min-h-[1.875rem] items-center gap-0.5 px-[0.4375rem] @max-sm/tray:flex-wrap">
        <ComposerPlaceControls project={project} environment={environment} status={status} />
        <span className="min-w-2 flex-1 @max-sm/tray:hidden" />
        <ComposerModelControls {...model} />
      </div>
    </div>
  );
}

export function ComposerPlaceControls({
  project,
  environment,
  status,
}: ComposerPlaceControlsProps) {
  if (!project && !environment && !status) return null;

  return (
    <div className={cn(TRAY_GROUP, "@max-sm/tray:max-w-full")}>
      {project && (
        <ProjectPicker
          project={project}
          side="top"
          className={cn("[&>span]:max-w-28", TRAY_YIELDS_NEXT, TRAY_ICON_CHIP)}
        />
      )}
      {environment}
      {status && <ComposerTrayLocation status={status} />}
    </div>
  );
}

export function ComposerModelControls({
  contextUsage,
  compacting,
  threadCompactAtTokens,
  onCompactAtChange,
  providers,
  modelSelection,
  onModelSelectionChange,
}: ComposerModelControlsProps) {
  return (
    <div className={cn(TRAY_GROUP, "@max-sm/tray:ml-auto @max-sm/tray:max-w-full")}>
      <ComposerQuotaChip selection={modelSelection} />
      <div className={cn("flex", TRAY_YIELDS_NEXT, "min-w-24")}>
        <ModelPicker
          providers={providers}
          selection={modelSelection}
          onChange={onModelSelectionChange}
          align="end"
          variant="tray"
        />
      </div>
      {contextUsage && (
        <ComposerContextPopover
          usage={contextUsage}
          compacting={compacting}
          threadCompactAtTokens={threadCompactAtTokens}
          onCompactAtChange={onCompactAtChange}
        />
      )}
    </div>
  );
}
