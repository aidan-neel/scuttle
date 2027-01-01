import {
  AutoReviewCheckResult,
  type CreateReviewInput,
  PostReviewToPrResult,
  type ReviewChatInput,
  ReviewDetail,
  ReviewFinding,
  ReviewMessage,
  ReviewProof,
  ReviewSettings,
  ReviewSummary,
  type UpdateFindingInput,
  type UpdateReviewSettingsInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type ClientRequestOptions,
  lazyDecode,
  postJson,
  requestJsonSync,
  requestVoid,
} from "./httpHelpers.ts";

const decodeReviews = lazyDecode(Schema.Array(ReviewSummary));
const decodeReviewSummary = lazyDecode(ReviewSummary);
const decodeReviewDetail = lazyDecode(ReviewDetail);
const decodeFinding = lazyDecode(ReviewFinding);
const decodeMessage = lazyDecode(ReviewMessage);
const decodeProof = lazyDecode(ReviewProof);
const decodeSettings = lazyDecode(ReviewSettings);
const decodePostResult = lazyDecode(PostReviewToPrResult);
const decodeCheckResult = lazyDecode(AutoReviewCheckResult);

export interface ScuttleReviewApi {
  readonly listReviews: (options?: {
    readonly projectId?: string;
    readonly status?: string;
    readonly limit?: number;
  }) => Promise<ReadonlyArray<ReviewSummary>>;
  readonly getReview: (reviewId: string) => Promise<ReviewDetail>;
  readonly createReview: (input: CreateReviewInput) => Promise<ReviewSummary>;
  readonly cancelReview: (reviewId: string) => Promise<ReviewSummary>;
  readonly rerunReview: (
    reviewId: string,
    input?: { readonly instructions?: string; readonly mode?: "spark" | "flash" | "deep" },
  ) => Promise<ReviewSummary>;
  readonly deleteReview: (reviewId: string) => Promise<void>;
  readonly updateFinding: (
    reviewId: string,
    findingId: string,
    input: UpdateFindingInput,
  ) => Promise<ReviewFinding>;
  readonly sendReviewChat: (reviewId: string, input: ReviewChatInput) => Promise<ReviewMessage>;
  readonly postReviewToPr: (reviewId: string) => Promise<PostReviewToPrResult>;
  readonly getReviewProof: (reviewId: string) => Promise<ReviewProof>;
  readonly runReviewProof: (reviewId: string) => Promise<ReviewProof>;
  readonly getReviewSettings: () => Promise<ReviewSettings>;
  readonly updateReviewSettings: (input: UpdateReviewSettingsInput) => Promise<ReviewSettings>;
  readonly runAutoReviewCheck: () => Promise<AutoReviewCheckResult>;
}

const queryString = (entries: Record<string, string | number | undefined>) => {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) qs.set(key, String(value));
  }
  return qs.size > 0 ? `?${qs.toString()}` : "";
};

export const createScuttleReviewApi = (
  baseUrl?: string,
  options?: ClientRequestOptions,
): ScuttleReviewApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode, options));

  const reviewPath = (reviewId: string, suffix = "") =>
    `/api/reviews/${encodeURIComponent(reviewId)}${suffix}`;

  return {
    listReviews: (filter) =>
      json(
        `/api/reviews${queryString({
          projectId: filter?.projectId,
          status: filter?.status,
          limit: filter?.limit,
        })}`,
        undefined,
        decodeReviews,
      ),
    getReview: (reviewId) => json(reviewPath(reviewId), undefined, decodeReviewDetail),
    createReview: (input) => json("/api/reviews", postJson(input), decodeReviewSummary),
    cancelReview: (reviewId) =>
      json(reviewPath(reviewId, "/cancel"), postJson(), decodeReviewSummary),
    rerunReview: (reviewId, input) =>
      json(reviewPath(reviewId, "/rerun"), postJson(input ?? {}), decodeReviewSummary),
    deleteReview: (reviewId) =>
      Effect.runPromise(requestVoid(baseUrl, reviewPath(reviewId), { method: "DELETE" }, options)),
    updateFinding: (reviewId, findingId, input) =>
      json(
        reviewPath(reviewId, `/findings/${encodeURIComponent(findingId)}`),
        { method: "PATCH", body: JSON.stringify(input) },
        decodeFinding,
      ),
    sendReviewChat: (reviewId, input) =>
      json(reviewPath(reviewId, "/chat"), postJson(input), decodeMessage),
    postReviewToPr: (reviewId) =>
      json(reviewPath(reviewId, "/post-pr"), postJson(), decodePostResult),
    getReviewProof: (reviewId) => json(reviewPath(reviewId, "/proof"), undefined, decodeProof),
    runReviewProof: (reviewId) => json(reviewPath(reviewId, "/proof"), postJson(), decodeProof),
    getReviewSettings: () => json("/api/review-settings", undefined, decodeSettings),
    updateReviewSettings: (input) =>
      json("/api/review-settings", { method: "PUT", body: JSON.stringify(input) }, decodeSettings),
    runAutoReviewCheck: () => json("/api/review-settings/check-now", postJson(), decodeCheckResult),
  };
};
