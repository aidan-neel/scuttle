import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelSelection } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  checkAntigravityOrchestrationPolicy,
  isAntigravityInstance,
} from "../../providers/antigravityPolicy.ts";
import { runOneShotTurn } from "../../providers/oneShotTurn.ts";
import { getHarnessAdapter } from "../../providers/registry.ts";
import type { ProviderService } from "../ProviderService.ts";
import { reviewError, type ReviewError } from "./reviewError.ts";
import { redactSecrets } from "./reviewDetectors.ts";

export interface ReviewCall {
  readonly role: "review" | "hunt" | "verify" | "chat";
  readonly selection: ModelSelection;
  readonly prompt: string;
  readonly signal: AbortSignal;
}
export type ReviewRunner = (call: ReviewCall) => Effect.Effect<string, ReviewError>;

export const resolveModel = Effect.fn("Review.resolveModel")(function* (
  providers: Pick<ProviderService["Service"], "listSnapshots">,
  selection: ModelSelection | null,
) {
  if (selection) return selection;
  for (const provider of yield* providers.listSnapshots()) {
    if (!provider.enabled || provider.status !== "ready" || provider.kind === "antigravity")
      continue;
    const model =
      provider.defaultModel ||
      provider.models.find((item) => item.isDefault)?.slug ||
      provider.models[0]?.slug;
    if (model)
      return {
        providerId: provider.id,
        providerKind: provider.kind,
        model,
      } satisfies ModelSelection;
  }
  return yield* reviewError("No review model is ready. Connect a provider or choose a model.");
});

export const makeReviewRunner = (
  providers: ProviderService["Service"],
  dataDir: string,
): ReviewRunner =>
  Effect.fn("Review.runModel")(function* ({ selection, prompt, signal }: ReviewCall) {
    const config = yield* providers
      .getConfig(selection.providerId)
      .pipe(Effect.mapError((error) => reviewError(error.message)));
    if (!config.enabled || config.kind !== selection.providerKind || !selection.model.trim())
      return yield* reviewError("The selected review model is unavailable.");
    const blocked = checkAntigravityOrchestrationPolicy({
      callerProviderKind: undefined,
      targetProviderKind: isAntigravityInstance(config) ? "antigravity" : config.kind,
      actionLabel: "running a review",
    });
    if (blocked) return yield* reviewError(blocked);
    const outcome = yield* Effect.tryPromise({
      try: async (interrupted) => {
        const cwd = await mkdtemp(join(tmpdir(), "scuttle-review-"));
        try {
          return await runOneShotTurn({
            adapter: getHarnessAdapter(config.kind),
            signal: AbortSignal.any([signal, interrupted]),
            timeoutMs: 180000,
            maxOutputBytes: 65536,
            turn: {
              cwd,
              config,
              prompt: redactSecrets(prompt),
              model: selection.model,
              effort: selection.effort,
              runtimeMode: "approval-required",
              interactionMode: "default",
              dataDir,
            },
          });
        } finally {
          await rm(cwd, { recursive: true, force: true });
        }
      },
      catch: () => reviewError("Could not run the review model."),
    });
    if (outcome.kind === "failed")
      return yield* reviewError(redactSecrets(outcome.reason).slice(0, 500));
    return redactSecrets(outcome.text);
  });
