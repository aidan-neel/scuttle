import {
  type FindingVoter,
  type ModelSelection,
  type ReviewBudget,
  type ReviewDiffFile,
  type ReviewFinding,
  type ReviewMetrics,
  type ReviewMode,
  type ReviewSeats,
  type ReviewSettings,
  type ReviewStage,
  reviewVendor,
} from "@scuttle/contracts";
import type { ReviewId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { mergeVotes, priority, votesOf, withVotes } from "./reviewAdjudicate.ts";
import { anchorCandidates, consolidate, toFinding } from "./reviewConsolidate.ts";
import { detectFindings, redactSecrets } from "./reviewDetectors.ts";
import { changedLines } from "./reviewDiff.ts";
import { reviewError } from "./reviewError.ts";
import type { ReviewCall, ReviewRunner } from "./reviewModel.ts";
import { parseCandidates, parseVerdicts, reviewPrompt, verifyPrompt } from "./reviewPrompts.ts";

export const initialMetrics = (): ReviewMetrics => ({
  filesReviewed: 0,
  filesOmitted: 0,
  unitsTotal: 0,
  unitsCompleted: 0,
  candidatesFound: 0,
  candidatesVerified: 0,
  candidatesRefuted: 0,
  durationMs: 0,
  modelCalls: 0,
});

export const partitionUnits = (files: readonly ReviewDiffFile[], budget: ReviewBudget) => {
  const size = files.reduce((sum, f) => sum + f.patch.length, 0);
  const count = Math.min(files.length, { low: 1, medium: size > 48000 ? 3 : 2, high: 4 }[budget]);
  const units: ReviewDiffFile[][] = [];
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  let remaining = size;
  let unit: ReviewDiffFile[] = [];
  let length = 0;
  for (const [index, file] of sorted.entries()) {
    const slots = count - units.length;
    if (
      unit.length &&
      slots > 1 &&
      (length >= remaining / slots || sorted.length - index === slots - 1)
    ) {
      units.push(unit);
      remaining -= length;
      unit = [];
      length = 0;
    }
    unit.push(file);
    length += file.patch.length;
  }
  if (unit.length) units.push(unit);
  return units;
};

interface PipelineInput {
  readonly reviewId: ReviewId;
  readonly files: readonly ReviewDiffFile[];
  readonly filesOmitted: number;
  readonly settings: ReviewSettings;
  readonly mode: ReviewMode;
  readonly budget: ReviewBudget;
  readonly seats: Pick<ReviewSeats, "reviewers" | "verifier">;
  readonly instructions: string;
  readonly guidelines: string;
  readonly signal: AbortSignal;
  readonly run: ReviewRunner;
  readonly source: (path: string) => Effect.Effect<string>;
  readonly progress: (stage: ReviewStage, metrics: ReviewMetrics) => void;
}

const modelVoter = (selection: ModelSelection): FindingVoter => ({
  kind: "model",
  vendor: reviewVendor(selection) ?? selection.providerKind,
  selection,
});

export const runReviewPipeline = Effect.fn("Review.pipeline")(function* (input: PipelineInput) {
  const { reviewId, files, filesOmitted, mode, budget, seats, settings, signal, guidelines } =
    input;
  const started = Date.now();
  const units = partitionUnits(files, mode === "deep" ? budget : "low");
  let metrics = {
    ...initialMetrics(),
    filesReviewed: files.length,
    filesOmitted,
    unitsTotal: units.length * seats.reviewers.length,
  };
  const progress = (stage: ReviewStage) =>
    input.progress(stage, { ...metrics, durationMs: Date.now() - started });
  const call = Effect.fn("Review.call")(function* (
    role: ReviewCall["role"],
    model: ModelSelection,
    prompt: string,
  ) {
    if (signal.aborted) return yield* reviewError("Cancelled.");
    metrics = { ...metrics, modelCalls: metrics.modelCalls + 1 };
    return yield* input.run({
      role,
      prompt,
      signal,
      selection: { ...model, effort: mode === "spark" ? "low" : (model.effort ?? budget) },
    });
  });
  const review = Effect.fn("Review.unit")(function* (
    reviewer: ModelSelection,
    unit: ReviewDiffFile[],
  ) {
    const focus =
      mode === "spark"
        ? "Give a quick first pass for concrete regressions."
        : "Trace bugs, security boundaries, performance regressions, logic and edge cases, repository rule violations and weakened tests. Check each lens independently.";
    const prompt = reviewPrompt(focus, unit, guidelines, input.instructions);
    const output = yield* call("review", reviewer, prompt);
    const candidates = yield* parseCandidates(output);
    metrics = { ...metrics, unitsCompleted: metrics.unitsCompleted + 1 };
    progress("reviewing");
    return anchorCandidates(unit, candidates);
  });
  progress("reviewing");
  const passes = yield* Effect.forEach(
    seats.reviewers,
    (reviewer) =>
      Effect.forEach(units, (unit) => review(reviewer, unit), { concurrency: 4 }).pipe(
        Effect.map((found) => ({ reviewer, items: found.flat() })),
        Effect.result,
      ),
    { concurrency: "unbounded" },
  );
  // One reviewer going down leaves a smaller panel. Only losing all of them ends the review.
  const reviewed = passes.flatMap((pass) => (Result.isSuccess(pass) ? [pass.success] : []));
  const lead = reviewed[0];
  if (!lead) {
    const failure = passes.find(Result.isFailure);
    return yield* failure ? Effect.fail(failure.failure) : reviewError("No reviewer was seated.");
  }
  const detected = mode === "spark" ? [] : detectFindings(files);
  const claims = [
    ...detected.map((item) => ({ item, voter: { kind: "detector" } as const })),
    ...reviewed.flatMap(({ reviewer, items }) =>
      items.map((item) => ({ item, voter: modelVoter(reviewer) })),
    ),
  ];
  if (mode === "deep" && files.length) {
    const focus =
      "Hunt for cross-file failures in the whole change. Trace callers, shared state and contracts across file boundaries. Look for problems missed by the first pass.";
    const prompt = reviewPrompt(focus, files, guidelines, input.instructions);
    const output = yield* call("hunt", lead.reviewer, prompt);
    for (const item of yield* parseCandidates(output))
      claims.push({ item, voter: modelVoter(lead.reviewer) });
  }
  const anchored = claims.filter(({ item }) => anchorCandidates(files, [item]).length > 0);
  metrics = { ...metrics, candidatesFound: anchored.length };
  const withSilentReviewers = (finding: ReviewFinding) => {
    const flagged = votesOf(finding).map((vote) => vote.voter);
    const silent = reviewed
      .map(({ reviewer }) => modelVoter(reviewer))
      .filter((voter) => !flagged.some((other) => Bun.deepEquals(other, voter)));
    return withVotes(
      finding,
      mergeVotes(
        votesOf(finding),
        silent.map((voter) => ({ voter, stance: "silent" })),
      ),
    );
  };
  const candidates = consolidate(
    anchored.map(({ item, voter }) => toFinding(reviewId, item, voter)),
    true,
  ).map(withSilentReviewers);
  const toVerify = candidates.filter(
    (item) => mode === "deep" || (mode === "flash" && priority[item.severity] >= priority.medium),
  );
  const verified = new Map<string, ReviewFinding>();
  if (toVerify.length) {
    progress("verifying");
    const batches: ReviewFinding[][] = [];
    for (let i = 0; i < toVerify.length; i += 8) batches.push(toVerify.slice(i, i + 8));
    yield* Effect.forEach(
      batches,
      (batch) =>
        Effect.gen(function* () {
          const sources = new Map<string, string[]>();
          const context: string[] = [];
          for (const claim of batch) {
            if (!sources.has(claim.filePath)) {
              const source = redactSecrets(yield* input.source(claim.filePath));
              sources.set(claim.filePath, source ? source.split("\n") : []);
            }
            const line = claim.startLine ?? 1;
            const start = Math.max(0, line - 31);
            const snippet = sources
              .get(claim.filePath)
              ?.slice(start, line + 30)
              .map((s, i) => `${start + i + 1} ${s}`)
              .join("\n");
            const patch = files.find((file) => file.path === claim.filePath)?.patch ?? "";
            const hunk = patch
              .split(/(?=^@@ )/m)
              .find((part) =>
                Array.from(changedLines(part)).some((change) => change.line === line),
              );
            context.push([hunk?.slice(0, 4000), snippet?.slice(0, 6000)].join("\n"));
          }
          const output = yield* call(
            "verify",
            seats.verifier,
            verifyPrompt(batch, context, guidelines),
          );
          const { verdicts } = yield* parseVerdicts(output);
          for (const [index, item] of batch.entries()) {
            const verdict = verdicts.find((v) => v.index === index);
            if (!verdict || !verdict.evidence.trim() || verdicts.length !== batch.length)
              return yield* reviewError("Verifier did not supply evidence for every claim.");
            const votes = mergeVotes(votesOf(item), [
              {
                voter: modelVoter(seats.verifier),
                stance: verdict.status === "verified" ? "confirmed" : "refuted",
                note: verdict.evidence,
              },
            ]);
            verified.set(
              item.id,
              withVotes(
                {
                  ...item,
                  verificationStatus: verdict.status,
                  verificationNote: verdict.evidence,
                },
                votes,
              ),
            );
          }
        }),
      { concurrency: 3 },
    );
  }
  const findings = consolidate(
    candidates.map((item) => verified.get(item.id) ?? item),
    settings.reportLowSeverity,
  );
  const candidatesVerified = [...verified.values()].filter(
    (item) => item.verificationStatus === "verified",
  ).length;
  metrics = {
    ...metrics,
    candidatesVerified,
    candidatesRefuted: verified.size - candidatesVerified,
    durationMs: Date.now() - started,
  };
  progress("consolidating");
  return { findings, metrics };
});
