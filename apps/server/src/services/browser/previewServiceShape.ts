import type {
  PreviewActionInput,
  PreviewAppearanceInput,
  PreviewEvaluateInput,
  PreviewHistoryInput,
  PreviewNavigateInput,
  PreviewOpenInput,
  PreviewResizeInput,
  PreviewSnapshot,
  PreviewTab,
  PreviewWaitForInput,
} from "@scuttle/contracts";
import type { PreviewTabId, ThreadId } from "@scuttle/shared/ids";
import type * as Effect from "effect/Effect";
import type { PreviewServiceError } from "../PreviewService.ts";
import type { PreviewLifetime } from "./previewTabSession.ts";
import type { BrowserErrorDeltaTracker } from "../review/proof/browserProof.ts";
export interface PreviewServiceShape {
  readonly errors: (
    tabId: PreviewTabId,
    threadId: ThreadId,
    cursor?: number,
  ) => Effect.Effect<ReturnType<BrowserErrorDeltaTracker["snapshotSince"]>, PreviewServiceError>;
  readonly reapIdle: (cutoff: number) => Effect.Effect<void>;
  readonly listTabs: (threadId?: ThreadId) => Effect.Effect<ReadonlyArray<PreviewTab>>;
  readonly getTab: (tabId: PreviewTabId) => Effect.Effect<PreviewTab, PreviewServiceError>;
  readonly openTab: (
    input: PreviewOpenInput,
    lifetime?: PreviewLifetime,
  ) => Effect.Effect<PreviewTab, PreviewServiceError>;
  readonly closeTab: (tabId: PreviewTabId) => Effect.Effect<void, PreviewServiceError>;
  readonly navigate: (
    tabId: PreviewTabId,
    input: PreviewNavigateInput,
  ) => Effect.Effect<PreviewTab, PreviewServiceError>;
  readonly history: (
    tabId: PreviewTabId,
    input: PreviewHistoryInput,
  ) => Effect.Effect<PreviewTab, PreviewServiceError>;
  readonly resize: (
    tabId: PreviewTabId,
    input: PreviewResizeInput,
  ) => Effect.Effect<PreviewTab, PreviewServiceError>;
  readonly setAppearance: (
    tabId: PreviewTabId,
    input: PreviewAppearanceInput,
  ) => Effect.Effect<PreviewTab, PreviewServiceError>;
  readonly snapshot: (
    tabId: PreviewTabId,
    opts?: { readonly includeImage?: boolean; readonly savePath?: string },
  ) => Effect.Effect<PreviewSnapshot, PreviewServiceError>;
  readonly performAction: (
    tabId: PreviewTabId,
    input: PreviewActionInput,
  ) => Effect.Effect<PreviewTab, PreviewServiceError>;
  readonly evaluate: (
    tabId: PreviewTabId,
    input: PreviewEvaluateInput,
  ) => Effect.Effect<{ readonly value: unknown }, PreviewServiceError>;
  readonly waitFor: (
    tabId: PreviewTabId,
    input: PreviewWaitForInput,
  ) => Effect.Effect<PreviewTab, PreviewServiceError>;
  readonly captureScreenshot: (
    tabId: PreviewTabId,
  ) => Effect.Effect<Uint8Array, PreviewServiceError>;
  readonly glance: (tabId: PreviewTabId) => Effect.Effect<Uint8Array, PreviewServiceError>;
}
