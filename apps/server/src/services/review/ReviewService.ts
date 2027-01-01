import { slotValue } from "@scuttle/contracts";
import type {
  CreateReviewInput,
  ModelSelection,
  ReviewChatInput,
  ReviewFinding,
  ReviewMessage,
  ReviewMode,
  ReviewSummary,
  ReviewTarget,
  UpdateFindingInput,
} from "@scuttle/contracts";
import { ReviewId, ReviewMessageId, type ReviewFindingId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import { ServerConfig } from "../../config.ts";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { ProjectService } from "../ProjectService.ts";
import { ProviderService } from "../ProviderService.ts";
import { UsageLimitService } from "../UsageLimitService.ts";
import { ModelTierService } from "../ModelTierService.ts";
import { ProofService } from "./proof/ProofService.ts";
import { ReviewSettingsStore } from "./ReviewSettingsStore.ts";
import { diffChapters } from "./reviewChapters.ts";
import { makeDismissalStore } from "./reviewDismissals.ts";
import { redactSecrets } from "./reviewDetectors.ts";
import { reviewDiff, fileContext } from "./reviewDiff.ts";
import { reviewError } from "./reviewError.ts";
import { postPullReview, resolvePull } from "./reviewForge.ts";
import { reviewGuidelines } from "./reviewGuidelines.ts";
import { makeReviewRunner, resolveModel, type ReviewRunner } from "./reviewModel.ts";
import { initialMetrics, runReviewPipeline } from "./reviewPipeline.ts";
import { chatPrompt } from "./reviewPrompts.ts";
import { pickReviewSeats, readAuthorVendor } from "./reviewSeats.ts";
import { makeReviewStore, type ReviewFilter } from "./reviewStore.ts";
import { readReviewWorktree } from "./reviewWorktree.ts";
import { settleFindings } from "./reviewVerdict.ts";

const titleFor = (target: ReviewTarget) => {
  switch (target.kind) {
    case "uncommitted":
      return target.stagedOnly ? "Staged changes" : "Uncommitted changes";
    case "branch":
      return `${target.baseRef}...${target.headRef}`;
    case "pull_request":
      return `#${target.prNumber} ${target.title}`;
  }
};
const active = (review: ReviewSummary) => review.status === "running" || review.status === "queued";
const completedAt = () => new Date().toISOString();
interface RerunInput {
  readonly mode?: ReviewMode;
  readonly instructions?: string;
}

const make = (runner: CommandRunner, override?: ReviewRunner) =>
  Effect.gen(function* () {
    const { db } = yield* SqliteDatabase;
    const store = makeReviewStore(db, yield* EventBus);
    const settingsStore = yield* ReviewSettingsStore;
    const projects = yield* ProjectService;
    const providers = yield* ProviderService;
    const limits = yield* UsageLimitService;
    const modelTiers = yield* ModelTierService;
    const proofs = yield* ProofService;
    const dismissals = makeDismissalStore(db);
    const stores = { store, dismissals };
    const run = override ?? makeReviewRunner(providers, (yield* ServerConfig).dataDir);
    const scope = yield* Effect.scope;
    const running = new Map<ReviewId, { controller: AbortController; fiber: Fiber.Fiber<void> }>();
    const posting = Semaphore.makeUnsafe(1);
    const slots = Semaphore.makeUnsafe(3);

    for (const status of ["queued", "running"] as const) {
      for (const review of store.list({ status, limit: -1 }))
        store.save({
          ...review,
          status: "failed",
          stage: "failed",
          error: "Review interrupted by a server restart.",
          completedAt: completedAt(),
        });
    }
    const get = Effect.fn("ReviewService.get")(function* (id: ReviewId) {
      const review = store.get(id);
      if (!review) return yield* reviewError("Review was not found.");
      return review;
    });
    const listReviews = Effect.fn("ReviewService.listReviews")(function* (
      filter: ReviewFilter = {},
    ) {
      return yield* Effect.sync(() => store.list(filter));
    });
    const getReview = Effect.fn("ReviewService.getReview")(function* (id: ReviewId) {
      const detail = store.detail(yield* get(id));
      return { ...detail, chapters: diffChapters(detail.diffFiles) };
    });

    const seatReview = Effect.fn("ReviewService.seatReview")(function* (
      review: ReviewSummary,
      projectPath: string,
      pinnedVerifier: ModelSelection | null,
    ) {
      const tiers = yield* modelTiers.resolveFor({ projectId: review.projectId });
      const seats = pickReviewSeats({
        pinned: review.modelSelection,
        pinnedVerifier,
        authorVendor: readAuthorVendor(db, {
          projectId: review.projectId,
          projectPath,
          checkout: review.worktreePath ?? projectPath,
          target: review.target,
        }),
        panel: slotValue(tiers.panel) ?? [],
        mode: review.mode,
        providers: yield* providers.listSnapshots(),
        limits: yield* limits.cached(),
      });
      return (
        seats ??
        (yield* reviewError("No review model is ready. Connect a provider or choose a model."))
      );
    });

    const postReviewToPr = Effect.fn("ReviewService.postReviewToPr")(function* (id: ReviewId) {
      return yield* posting.withPermit(
        Effect.gen(function* () {
          const review = yield* get(id);
          if (review.target.kind !== "pull_request")
            return yield* reviewError("A pull request is required.");
          if (review.postedToPrAt)
            return {
              reviewId: id,
              prUrl: review.target.url,
              postedAt: review.postedToPrAt,
              postedComments: 0,
            };
          const project = yield* projects.get(review.projectId);
          const settings = yield* settingsStore.get();
          const result = yield* postPullReview(
            runner,
            project.path,
            store.detail(review),
            settings,
          );
          const { error: _error, ...latest } = yield* get(id);
          store.save({ ...latest, postedToPrAt: result.postedAt });
          return result;
        }),
      );
    });

    const execute = Effect.fn("ReviewService.execute")(function* (
      queued: ReviewSummary,
      projectPath: string,
      signal: AbortSignal,
    ) {
      const { id, mode, budget } = queued;
      const cwd = queued.worktreePath ?? projectPath;
      if (signal.aborted || !store.get(id)) return;
      let review = store.save({ ...queued, status: "running", stage: "preparing" });
      const settings = yield* settingsStore.get();
      const target =
        queued.target.kind === "pull_request"
          ? yield* resolvePull(runner, cwd, queued.target)
          : queued.target;
      if (signal.aborted || !store.get(id)) return;
      review = store.save({ ...review, target, title: titleFor(target), stage: "inventory" });
      const { files, filesOmitted } = yield* reviewDiff(runner, cwd, target, settings.ignoredPaths);
      if (target.kind === "pull_request") yield* resolvePull(runner, cwd, target);
      if (signal.aborted || !store.get(id)) return;
      const safe = files.map((file) => ({ ...file, patch: redactSecrets(file.patch) }));
      store.setDiff(id, safe);
      const seats = yield* seatReview(review, projectPath, settings.verifierModelSelection);
      review = { ...review, seats, modelSelection: seats.reviewers[0] ?? null };
      // Checks run the change's own scripts, so a pull request's code waits for an explicit run.
      if (queued.trigger === "manual" && mode !== "spark" && target.kind !== "pull_request")
        yield* proofs.run(id).pipe(Effect.ignore);
      const guidelines = yield* reviewGuidelines(cwd, settings.guidelines);
      const { findings, metrics } = yield* runReviewPipeline({
        reviewId: id,
        files: safe,
        filesOmitted,
        mode,
        budget,
        seats,
        settings,
        signal,
        run,
        guidelines,
        instructions: review.instructions ?? "",
        source: (path) => fileContext(runner, cwd, target, path),
        progress: (stage, metrics) => {
          if (!signal.aborted && store.get(id)) review = store.save({ ...review, stage, metrics });
        },
      });
      if (signal.aborted || !store.get(id)) return;
      const durationMs = Date.now() - Date.parse(review.createdAt);
      const settled = settleFindings(
        stores,
        { ...review, metrics: { ...metrics, durationMs } },
        findings,
        yield* proofs.read(id),
      );
      store.save(
        {
          ...settled.review,
          status: "passed",
          stage: "completed",
          completedAt: completedAt(),
        },
        settled.findings,
      );
      // The checks may have finished while the findings were being saved.
      yield* proofs.read(id);
      if (target.kind !== "pull_request" || review.trigger === "manual") return;
      const latest = yield* settingsStore.get();
      if (
        latest.autoReviewEnabled &&
        latest.posting.postResultsToPr &&
        !latest.excludedProjectIds.includes(review.projectId)
      )
        yield* postReviewToPr(id);
    });

    const enqueue = Effect.fn("ReviewService.enqueue")(function* (
      input: CreateReviewInput,
      keys: readonly string[],
      worktree?: string,
    ) {
      const project = yield* projects.get(input.projectId);
      if (project.environment || project.folderMissing || !project.isGitRepo)
        return yield* reviewError("Choose an available local Git project.");
      const checkout =
        input.threadId === undefined
          ? worktree
          : yield* readReviewWorktree(db, project.id, input.threadId);
      const settings = yield* settingsStore.get();
      const id = ReviewId.make(crypto.randomUUID());
      const now = completedAt();
      const mode = input.mode ?? settings.mode;
      const queued: ReviewSummary = {
        id,
        projectId: project.id,
        projectName: project.name,
        title: titleFor(input.target),
        target: input.target,
        mode,
        budget: mode === "spark" ? "low" : (input.budget ?? settings.budget),
        modelSelection: input.modelSelection ?? settings.modelSelection,
        trigger: input.trigger ?? "manual",
        ...omitUndefined({ worktreePath: checkout === project.path ? undefined : checkout }),
        status: "queued",
        stage: "queued",
        ...omitUndefined({ instructions: input.instructions }),
        findingCounts: { high: 0, medium: 0, low: 0, info: 0, total: 0 },
        metrics: initialMetrics(),
        createdAt: now,
        updatedAt: now,
      };
      const controller = new AbortController();
      if (!store.insert(queued, keys)) return null;
      const fail = (message: string) =>
        Effect.sync(() => {
          const current = store.get(id);
          if (!current || controller.signal.aborted) return;
          store.save(
            active(current)
              ? {
                  ...current,
                  status: "failed",
                  stage: "failed",
                  error: message,
                  completedAt: completedAt(),
                }
              : { ...current, error: `Posting failed. ${message}` },
          );
        });
      const fiber = yield* slots.withPermit(execute(queued, project.path, controller.signal)).pipe(
        Effect.catch((error) => fail(error.message)),
        Effect.catchDefect(() => fail("Unexpected review failure.")),
        Effect.ensuring(
          Effect.sync(() => {
            controller.abort();
            running.delete(id);
          }),
        ),
        Effect.forkIn(scope),
      );
      running.set(id, { controller, fiber });
      return queued;
    });

    const createReview = Effect.fn("ReviewService.createReview")(function* (
      input: CreateReviewInput,
    ) {
      const review = yield* enqueue(input, []);
      if (!review) return yield* reviewError("Unable to enqueue the review.");
      return review;
    });
    const cancelReview = Effect.fn("ReviewService.cancelReview")(function* (id: ReviewId) {
      const review = yield* get(id);
      if (!active(review)) return review;
      const task = running.get(id);
      task?.controller.abort();
      const cancelled = store.save({
        ...review,
        status: "cancelled",
        stage: "cancelled",
        completedAt: completedAt(),
      });
      if (task) yield* Fiber.interrupt(task.fiber);
      return cancelled;
    });
    const deleteReview = Effect.fn("ReviewService.deleteReview")(function* (id: ReviewId) {
      yield* cancelReview(id);
      yield* proofs.cancel(id);
      const task = running.get(id);
      if (task) yield* Fiber.interrupt(task.fiber);
      store.remove(id);
    });
    const rerunReview = Effect.fn("ReviewService.rerunReview")(function* (
      id: ReviewId,
      input: RerunInput = {},
    ) {
      const review = yield* get(id);
      let target = review.target;
      if (target.kind === "pull_request") {
        const { headSha: _head, baseSha: _base, ...latest } = target;
        target = latest;
      }
      const next = yield* enqueue(
        {
          projectId: review.projectId,
          target,
          mode: input.mode ?? review.mode,
          budget: review.budget,
          // An automatic seat is picked again, so a new author still gets an outside reviewer.
          ...(review.seats?.pinned === false ? {} : { modelSelection: review.modelSelection }),
          ...omitUndefined({ instructions: input.instructions ?? review.instructions }),
        },
        [],
        review.worktreePath,
      );
      return next ?? (yield* reviewError("Unable to enqueue the review."));
    });
    const updateFinding = Effect.fn("ReviewService.updateFinding")(function* (
      id: ReviewId,
      findingId: ReviewFindingId,
      input: UpdateFindingInput,
    ) {
      const review = yield* get(id);
      const found = store.getFinding(id, findingId);
      if (!found) return yield* reviewError("Finding was not found.");
      const { dismissReason: _old, ...item } = found;
      if (input.state === "dismissed" && found.state !== "dismissed")
        dismissals.learn(review.projectId, found);
      if (input.state === "open") dismissals.forget(review.projectId, found);
      const updated: ReviewFinding = {
        ...item,
        state: input.state,
        ...omitUndefined({
          dismissReason: input.state === "dismissed" ? input.dismissReason : undefined,
        }),
        updatedAt: completedAt(),
      };
      const findings = store
        .detail(review)
        .findings.map((entry) => (entry.id === findingId ? updated : entry));
      const settled = settleFindings(stores, review, findings, yield* proofs.read(id));
      store.save(settled.review, settled.findings);
      return store.getFinding(id, findingId) ?? updated;
    });
    const sendReviewChat = Effect.fn("ReviewService.sendReviewChat")(function* (
      id: ReviewId,
      input: ReviewChatInput,
    ) {
      const detail = yield* getReview(id);
      const question = input.message.trim();
      if (!question && !input.rerun) return yield* reviewError("Enter a message.");
      const message = (role: ReviewMessage["role"], content: string): ReviewMessage => ({
        id: ReviewMessageId.make(crypto.randomUUID()),
        reviewId: id,
        role,
        content,
        createdAt: completedAt(),
      });
      const user = message("user", question || "Rerun this review.");
      let answer: string;
      if (input.rerun) {
        const next = yield* rerunReview(id, question ? { instructions: question } : {});
        answer = `Queued a new review (${next.id}).`;
      } else {
        const selection = yield* resolveModel(providers, detail.review.modelSelection);
        answer = yield* run({
          role: "chat",
          selection,
          prompt: chatPrompt(detail, question),
          signal: new AbortController().signal,
        });
      }
      const current = yield* get(id);
      const assistant = message("assistant", answer);
      store.addMessages([user, assistant]);
      store.save(current);
      return assistant;
    });

    return {
      listReviews,
      enqueue,
      getReview,
      createReview,
      cancelReview,
      deleteReview,
      rerunReview,
      updateFinding,
      sendReviewChat,
      postReviewToPr,
      readProof: proofs.read,
      runProof: proofs.run,
    };
  });

export class ReviewService extends Context.Service<
  ReviewService,
  Effect.Success<ReturnType<typeof make>>
>()("scuttle/server/ReviewService") {}
export const layer = (runner: CommandRunner, override?: ReviewRunner) =>
  Layer.effect(ReviewService, make(runner, override));
