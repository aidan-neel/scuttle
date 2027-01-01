import * as Layer from "effect/Layer";
import type { CommandRunner } from "./services/gitForge/processRunner.ts";
import * as AutoReviewWatcher from "./services/review/AutoReviewWatcher.ts";
import * as ModelStackPresetService from "./services/modelStack/ModelStackPresetService.ts";
import * as ProofService from "./services/review/proof/ProofService.ts";
import type { ProofRunner } from "./services/review/proof/proofRunner.ts";
import * as ReviewService from "./services/review/ReviewService.ts";
import * as ReviewSettingsStore from "./services/review/ReviewSettingsStore.ts";
import type { ReviewRunner } from "./services/review/reviewModel.ts";

export interface ReviewOptions {
  readonly enablePrWatchPolling?: boolean;
  readonly reviewRunner?: ReviewRunner;
  readonly proofRunner?: ProofRunner;
}

export const reviewLayer = (
  runner: CommandRunner,
  options?: ReviewOptions,
  browser?: Parameters<typeof ProofService.layer>[2],
) =>
  AutoReviewWatcher.layer(runner, options?.enablePrWatchPolling ?? false).pipe(
    Layer.provideMerge(ReviewService.layer(runner, options?.reviewRunner)),
    Layer.provideMerge(ProofService.layer(runner, options?.proofRunner, browser)),
    Layer.provideMerge(ReviewSettingsStore.layer),
    Layer.provideMerge(ModelStackPresetService.layer),
  );
