import * as Layer from "effect/Layer";
import type { CommandRunner } from "./services/gitForge/processRunner.ts";
import * as AutoReviewWatcher from "./services/review/AutoReviewWatcher.ts";
import * as ReviewService from "./services/review/ReviewService.ts";
import * as ReviewSettingsStore from "./services/review/ReviewSettingsStore.ts";
import type { ReviewRunner } from "./services/review/reviewModel.ts";

export interface ReviewOptions {
  readonly enablePrWatchPolling?: boolean;
  readonly reviewRunner?: ReviewRunner;
}

export const reviewLayer = (runner: CommandRunner, options?: ReviewOptions) =>
  AutoReviewWatcher.layer(runner, options?.enablePrWatchPolling ?? false).pipe(
    Layer.provideMerge(ReviewService.layer(runner, options?.reviewRunner)),
    Layer.provideMerge(ReviewSettingsStore.layer),
  );
