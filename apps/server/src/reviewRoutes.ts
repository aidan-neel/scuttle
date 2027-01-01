import {
  CreateReviewInput,
  ReviewChatInput,
  ReviewMode,
  ReviewStatus,
  UpdateFindingInput,
  UpdateReviewSettingsInput,
} from "@scuttle/contracts";
import { ProjectId, ReviewFindingId, ReviewId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  jsonError,
  notFoundByMessage,
  readAndDecode,
  readOptionalAndDecode,
} from "./httpHelpers.ts";
import { AutoReviewWatcher } from "./services/review/AutoReviewWatcher.ts";
import { ReviewService } from "./services/review/ReviewService.ts";
import { ReviewSettingsStore } from "./services/review/ReviewSettingsStore.ts";

export type ReviewApiServices = ReviewService | AutoReviewWatcher | ReviewSettingsStore;
const { respond, respondEmpty } = notFoundByMessage;
const Rerun = Schema.Struct({
  mode: Schema.optionalKey(ReviewMode),
  instructions: Schema.optionalKey(Schema.String),
});
const Filter = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  status: Schema.optionalKey(ReviewStatus),
  limit: Schema.optionalKey(
    Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 1000 })),
  ),
});

export const handleReviewApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ReviewApiServices> =>
  Effect.gen(function* () {
    const method = request.method;
    if (url.pathname === "/api/review-settings") {
      const settings = yield* ReviewSettingsStore;
      if (method === "GET") return yield* respond(settings.get());
      if (method === "PUT")
        return yield* respond(
          readAndDecode(request, UpdateReviewSettingsInput).pipe(Effect.flatMap(settings.update)),
        );
      return null;
    }
    if (url.pathname === "/api/review-settings/check-now" && method === "POST")
      return yield* respond((yield* AutoReviewWatcher).runAutoReviewCheck());

    const reviews = yield* ReviewService;
    if (url.pathname === "/api/reviews") {
      if (method === "GET") {
        const filter = Schema.decodeUnknownOption(Filter)(Object.fromEntries(url.searchParams));
        if (filter._tag === "None") return jsonError("Invalid review filter.", 400);
        return yield* respond(reviews.listReviews(filter.value));
      }
      if (method === "POST")
        return yield* respond(
          readAndDecode(request, CreateReviewInput).pipe(
            Effect.flatMap((input) => reviews.createReview({ ...input, trigger: "manual" })),
          ),
          201,
        );
      return null;
    }
    const match =
      /^\/api\/reviews\/([^/]+)(?:\/(cancel|rerun|chat|post-pr|proof)|\/findings\/([^/]+))?$/.exec(
        url.pathname,
      );
    if (!match?.[1]) return null;
    const decoded = yield* Effect.try(() =>
      match.slice(1).map((value) => (value ? decodeURIComponent(value) : value)),
    ).pipe(Effect.option);
    if (decoded._tag === "None" || !decoded.value[0])
      return jsonError("Invalid review identifier.", 400);
    const id = ReviewId.make(decoded.value[0]);
    if (decoded.value[2]) {
      if (method !== "PATCH") return null;
      const findingId = ReviewFindingId.make(decoded.value[2]);
      return yield* respond(
        readAndDecode(request, UpdateFindingInput).pipe(
          Effect.flatMap((input) => reviews.updateFinding(id, findingId, input)),
        ),
      );
    }
    if (!match[2]) {
      if (method === "GET") return yield* respond(reviews.getReview(id));
      if (method === "DELETE") return yield* respondEmpty(reviews.deleteReview(id));
    }
    if (method === "GET" && match[2] === "proof") return yield* respond(reviews.readProof(id));
    if (method !== "POST") return null;
    switch (match[2]) {
      case "proof":
        return yield* respond(
          readOptionalAndDecode(
            request,
            Schema.Struct({ previewUrl: Schema.optionalKey(Schema.NonEmptyString) }),
            {},
          ).pipe(Effect.flatMap((input) => reviews.runProof(id, input.previewUrl))),
        );
      case "cancel":
        return yield* respond(reviews.cancelReview(id));
      case "rerun":
        return yield* respond(
          readOptionalAndDecode(request, Rerun, {}).pipe(
            Effect.flatMap((input) => reviews.rerunReview(id, input)),
          ),
          201,
        );
      case "chat":
        return yield* respond(
          readAndDecode(request, ReviewChatInput).pipe(
            Effect.flatMap((input) => reviews.sendReviewChat(id, input)),
          ),
        );
      case "post-pr":
        return yield* respond(reviews.postReviewToPr(id));
      default:
        return null;
    }
  });
