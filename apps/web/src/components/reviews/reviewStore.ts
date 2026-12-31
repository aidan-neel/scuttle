import {
  createScuttleReviewApi,
  describeApiError,
  resourceValue,
  type ScuttleReviewApi,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import type {
  CreateReviewInput,
  ReviewDetail,
  ReviewFinding,
  ReviewMessage,
  ReviewMode,
  ReviewProof,
  ReviewSettings,
  ReviewSummary,
  ServerPushEvent,
  UpdateFindingInput,
  UpdateReviewSettingsInput,
} from "@scuttle/contracts";
import { upsertById } from "@/lib/collections.ts";
import { subscribePlatformEvents } from "@/lib/platformEvents.ts";
import { createResourceCache, refetchLoaded } from "@/lib/resourceCache.ts";
import { perWorkspace, targetBaseUrl } from "@/lib/workspaceScope.ts";
import { mergeReviewSettings } from "./reviewSettingsPatch.ts";

export const REVIEWS_KEY = "reviews";
export const SETTINGS_KEY = "settings";

const LIST_LIMIT = 200;

type ReviewList = ReadonlyArray<ReviewSummary>;

const createReviewStore = (target: WorkspaceTarget) => {
  let pendingApi: Promise<ScuttleReviewApi> | null = null;
  const getApi = () => {
    pendingApi ??= targetBaseUrl(target).then(
      (baseUrl) => createScuttleReviewApi(baseUrl),
      (error: unknown) => {
        pendingApi = null;
        throw error;
      },
    );
    return pendingApi;
  };

  const list = createResourceCache<ReviewList>({
    fetch: async () => (await getApi()).listReviews({ limit: LIST_LIMIT }),
    describeError: (error) => describeApiError(error, "Could not load reviews."),
  });
  const details = createResourceCache<ReviewDetail>({
    fetch: async (reviewId) => (await getApi()).getReview(reviewId),
    describeError: (error) => describeApiError(error, "Could not load this review."),
    maxEntries: 24,
  });
  const proofs = createResourceCache<ReviewProof>({
    fetch: async (reviewId) => (await getApi()).getReviewProof(reviewId),
    describeError: (error) => describeApiError(error, "Could not load the proof."),
    maxEntries: 24,
  });
  const settings = createResourceCache<ReviewSettings>({
    fetch: async () => (await getApi()).getReviewSettings(),
    describeError: (error) => describeApiError(error, "Could not load review settings."),
  });

  const applyReview = (review: ReviewSummary) => {
    list.patch(REVIEWS_KEY, (reviews) => {
      const known = reviews.find((item) => item.id === review.id);
      return known !== undefined && known.updatedAt > review.updatedAt
        ? reviews
        : upsertById(reviews, review);
    });
    details.patch(review.id, (detail) =>
      detail.review.updatedAt > review.updatedAt ? detail : { ...detail, review },
    );
  };

  /** Deleted from here. Evicting these would refetch a missing review until its page closes. */
  const removed = new Set<string>();

  const forgetReview = (reviewId: string) => {
    list.patch(REVIEWS_KEY, (reviews) => reviews.filter((review) => review.id !== reviewId));
    if (!removed.has(reviewId)) details.evict(reviewId);
  };

  const applyFinding = (finding: ReviewFinding) =>
    details.patch(finding.reviewId, (detail) => ({
      ...detail,
      findings: detail.findings.map((item) => (item.id === finding.id ? finding : item)),
    }));

  let settingsWrites = 0;
  let lastWrite: Promise<unknown> = Promise.resolve();

  const saveSettings = (patch: UpdateReviewSettingsInput): Promise<void> => {
    settings.patch(SETTINGS_KEY, (current) => mergeReviewSettings(current, patch));
    settingsWrites += 1;
    const write = lastWrite.then(async () => {
      try {
        const saved = await (await getApi()).updateReviewSettings(patch);
        if (settingsWrites === 1) settings.patch(SETTINGS_KEY, () => saved);
      } catch (error) {
        refetchLoaded(settings, SETTINGS_KEY);
        throw error;
      } finally {
        settingsWrites -= 1;
      }
    });
    lastWrite = write.catch(() => undefined);
    return write;
  };

  const onEvent = (event: ServerPushEvent) => {
    switch (event.kind) {
      case "review.upserted":
        applyReview(event.review);
        refetchLoaded(details, event.review.id);
        return;
      case "reviewProof.updated":
        proofs.patch(event.reviewId, () => event.proof);
        return;
      case "review.deleted":
        forgetReview(event.reviewId);
        return;
      case "reviewSettings.updated":
        if (settingsWrites === 0) settings.patch(SETTINGS_KEY, () => event.settings);
        return;
      default:
        return;
    }
  };
  subscribePlatformEvents(onEvent, target);

  const withApi = async <A>(run: (api: ScuttleReviewApi) => Promise<A>) => run(await getApi());

  return {
    list,
    details,
    proofs,
    settings,
    saveSettings,
    create: async (input: CreateReviewInput) => {
      const review = await withApi((api) => api.createReview(input));
      applyReview(review);
      return review;
    },
    cancel: async (reviewId: string) =>
      applyReview(await withApi((api) => api.cancelReview(reviewId))),
    rerun: async (reviewId: string, mode: ReviewMode) => {
      const review = await withApi((api) => api.rerunReview(reviewId, { mode }));
      applyReview(review);
      refetchLoaded(details, review.id);
      return review;
    },
    remove: async (reviewId: string) => {
      removed.add(reviewId);
      try {
        await withApi((api) => api.deleteReview(reviewId));
      } catch (error) {
        removed.delete(reviewId);
        throw error;
      }
      forgetReview(reviewId);
    },
    updateFinding: async (reviewId: string, findingId: string, input: UpdateFindingInput) =>
      applyFinding(await withApi((api) => api.updateFinding(reviewId, findingId, input))),
    runProof: async (reviewId: string) => {
      const proof = await withApi((api) => api.runReviewProof(reviewId));
      proofs.patch(reviewId, () => proof);
    },
    postToPr: async (reviewId: string) => {
      const result = await withApi((api) => api.postReviewToPr(reviewId));
      const posted = <R extends ReviewSummary>(review: R): R =>
        review.id === reviewId ? { ...review, postedToPrAt: result.postedAt } : review;
      list.patch(REVIEWS_KEY, (reviews) => reviews.map(posted));
      details.patch(reviewId, (detail) => ({ ...detail, review: posted(detail.review) }));
      return result;
    },
    sendChat: async (
      reviewId: string,
      input: { readonly message: string; readonly rerun: boolean },
    ): Promise<ReviewMessage> => {
      const message = await withApi((api) =>
        api.sendReviewChat(reviewId, {
          message: input.message,
          ...(input.rerun ? { rerun: true } : {}),
        }),
      );
      details.invalidate(reviewId);
      await details.ensure(reviewId).catch(() => undefined);
      return message;
    },
    checkNow: () => withApi((api) => api.runAutoReviewCheck()),
    find: (reviewId: string) =>
      resourceValue(list.get(REVIEWS_KEY))?.find((review) => review.id === reviewId),
  };
};

export type ReviewStore = ReturnType<typeof createReviewStore>;

export const reviewStoreFor = perWorkspace(createReviewStore);
