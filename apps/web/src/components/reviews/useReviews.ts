import { describeApiError, resourceError, resourceValue } from "@scuttle/client-runtime";
import type {
  ReviewDetail,
  ReviewProof,
  ReviewSettings,
  ReviewSummary,
  UpdateReviewSettingsInput,
} from "@scuttle/contracts";
import { useState } from "react";
import { useResource } from "@/lib/resourceCache.ts";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { isReviewActive, sortReviews } from "./reviewModel.ts";
import { type ReviewStore, REVIEWS_KEY, reviewStoreFor, SETTINGS_KEY } from "./reviewStore.ts";

/** Push events carry progress; polling covers a dropped socket while a review runs. */
const RUNNING_POLL_MS = 5_000;
const FRESH_MS = 30_000;
const PROOF_RUNNING_POLL_MS = 2_000;
/** Edits in the checkout send no event, so an open review looks for them itself. */
const PROOF_FRESHNESS_POLL_MS = 15_000;

export type Loadable<V> =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string; readonly retry: () => void }
  | { readonly kind: "ready"; readonly value: V };

export const useReviewStore = (): ReviewStore => reviewStoreFor(useWorkspaceTarget());

const livePolicy = (running: boolean) =>
  running ? { refreshMs: RUNNING_POLL_MS } : { staleMs: FRESH_MS };

export function useReviews(): Loadable<ReadonlyArray<ReviewSummary>> {
  const { list } = useReviewStore();
  const running = resourceValue(list.get(REVIEWS_KEY))?.some(isReviewActive) ?? false;
  const state = useResource(list, REVIEWS_KEY, livePolicy(running));
  const reviews = resourceValue(state);
  const error = resourceError(state);

  if (reviews !== undefined) return { kind: "ready", value: sortReviews(reviews) };
  if (error === null) return { kind: "loading" };
  return { kind: "error", message: error, retry: () => list.refresh(REVIEWS_KEY) };
}

export function useReviewDetail(reviewId: string): Loadable<ReviewDetail> {
  const { details } = useReviewStore();
  const cached = resourceValue(details.get(reviewId));
  const running = cached !== undefined && isReviewActive(cached.review);
  const state = useResource(details, reviewId, livePolicy(running));
  const detail = resourceValue(state);
  const error = resourceError(state);

  if (detail !== undefined) return { kind: "ready", value: detail };
  if (error === null) return { kind: "loading" };
  return { kind: "error", message: error, retry: () => details.refresh(reviewId) };
}

const isProofRunning = (proof: ReviewProof | undefined): boolean =>
  proof?.kind === "ready" && proof.bundle.status === "running";

export function useReviewProof(reviewId: string): Loadable<ReviewProof> {
  const { proofs } = useReviewStore();
  const running = isProofRunning(resourceValue(proofs.get(reviewId)));
  const state = useResource(proofs, reviewId, {
    refreshMs: running ? PROOF_RUNNING_POLL_MS : PROOF_FRESHNESS_POLL_MS,
  });
  const proof = resourceValue(state);
  const error = resourceError(state);

  if (proof !== undefined) return { kind: "ready", value: proof };
  if (error === null) return { kind: "loading" };
  return { kind: "error", message: error, retry: () => proofs.refresh(reviewId) };
}

export interface ReviewSettingsControl {
  readonly state: Loadable<ReviewSettings>;
  /** Why the last change was not saved; the control has already returned to the saved value. */
  readonly saveError: string | null;
  readonly update: (patch: UpdateReviewSettingsInput) => void;
}

export function useReviewSettings(): ReviewSettingsControl {
  const { settings: cache, saveSettings } = useReviewStore();
  const resource = useResource(cache, SETTINGS_KEY, { staleMs: FRESH_MS });
  const [saveError, setSaveError] = useState<string | null>(null);
  const settings = resourceValue(resource);
  const error = resourceError(resource);

  const update = (patch: UpdateReviewSettingsInput) => {
    setSaveError(null);
    saveSettings(patch).catch((cause: unknown) =>
      setSaveError(describeApiError(cause, "Could not save review settings.")),
    );
  };

  const state: Loadable<ReviewSettings> =
    settings !== undefined
      ? { kind: "ready", value: settings }
      : error === null
        ? { kind: "loading" }
        : { kind: "error", message: error, retry: () => cache.refresh(SETTINGS_KEY) };

  return { state, saveError, update };
}

/** Runs one request at a time, keeping its failure as a message to show beside the control. */
export function useReviewTask() {
  const [state, setState] = useState<{
    readonly pending: string | null;
    readonly error: string | null;
  }>({ pending: null, error: null });

  const run = async (name: string, fallback: string, task: () => Promise<unknown>) => {
    if (state.pending !== null) return false;
    setState({ pending: name, error: null });
    try {
      await task();
      setState({ pending: null, error: null });
      return true;
    } catch (cause) {
      setState({ pending: null, error: describeApiError(cause, fallback) });
      return false;
    }
  };

  return { ...state, run, clearError: () => setState((s) => ({ ...s, error: null })) };
}
