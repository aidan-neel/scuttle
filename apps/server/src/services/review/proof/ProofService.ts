import { captureBrowserProof } from "./browserProof.ts";

import {
  type ProofBundle,
  type ProofCheck,
  ProofBundle as ProofBundleSchema,
  type ReviewProof,
} from "@scuttle/contracts";
import type { ReviewId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SqliteDatabase } from "../../../persistence/Sqlite.ts";
import { EventBus } from "../../EventBus.ts";
import type { CommandRunner } from "../../gitForge/processRunner.ts";
import { ProjectService } from "../../ProjectService.ts";
import { makeDismissalStore } from "../reviewDismissals.ts";
import { reviewError, type ReviewError } from "../reviewError.ts";
import { makeReviewStore } from "../reviewStore.ts";
import { refreshVerdict } from "../reviewVerdict.ts";
import { planProof } from "./proofCommands.ts";
import { type ProofRunner, runProofCheck } from "./proofRunner.ts";
import { findProofCheckout, proofFreshness, readTreeBinding } from "./treeBinding.ts";

export class ProofService extends Context.Service<
  ProofService,
  {
    readonly read: (id: ReviewId) => Effect.Effect<ReviewProof, ReviewError>;
    /** Starts the project's own checks and returns once they are under way. */
    readonly run: (id: ReviewId, previewUrl?: string) => Effect.Effect<ReviewProof, ReviewError>;
    readonly cancel: (id: ReviewId) => Effect.Effect<void>;
  }
>()("scuttle/server/ProofService") {}

const decodeBundle = Schema.decodeUnknownOption(Schema.fromJsonString(ProofBundleSchema));

type BrowserOptions = Pick<Parameters<typeof captureBrowserProof>[0], "engine" | "screenshotDir">;
const make = (runner: CommandRunner, runCheck: ProofRunner, browser?: BrowserOptions) =>
  Effect.gen(function* () {
    const { db } = yield* SqliteDatabase;
    const bus = yield* EventBus;
    const projects = yield* ProjectService;
    const scope = yield* Effect.scope;
    const stores = { store: makeReviewStore(db, bus), dismissals: makeDismissalStore(db) };
    const slots = Semaphore.makeUnsafe(1);
    const running = new Map<ReviewId, Fiber.Fiber<void>>();

    const readBundle = (id: ReviewId): ProofBundle | null => {
      const row = db
        .query<{ readonly bundle_json: string }, [string]>(
          "SELECT bundle_json FROM review_proofs WHERE review_id = ?",
        )
        .get(id);
      return Option.getOrNull(decodeBundle(row?.bundle_json));
    };
    const writeBundle = (bundle: ProofBundle) => {
      if (!stores.store.get(bundle.reviewId)) return;
      db.query(
        `INSERT INTO review_proofs (review_id, bundle_json) VALUES (?, ?)
         ON CONFLICT(review_id) DO UPDATE SET bundle_json = excluded.bundle_json`,
      ).run(bundle.reviewId, JSON.stringify(bundle));
    };
    const announce = (id: ReviewId, proof: ReviewProof) => {
      if (!stores.store.get(id)) return;
      bus.publishSync({ kind: "reviewProof.updated", reviewId: id, proof });
      refreshVerdict(stores, id, proof);
    };
    const interrupted = (bundle: ProofBundle): ProofBundle => ({
      ...bundle,
      status: "interrupted",
      checks: bundle.checks.map((check) =>
        check.status === "running" ? { ...check, status: "pending" } : check,
      ),
    });

    for (const row of db
      .query<{ readonly bundle_json: string }, []>("SELECT bundle_json FROM review_proofs")
      .all()) {
      const bundle = Option.getOrNull(decodeBundle(row.bundle_json));
      if (bundle?.status === "running") writeBundle(interrupted(bundle));
    }

    const locate = Effect.fn("ProofService.locate")(function* (id: ReviewId) {
      const review = stores.store.get(id);
      if (!review) return yield* reviewError("Review was not found.");
      const project = yield* projects
        .get(review.projectId)
        .pipe(Effect.mapError((error) => reviewError(error.message)));
      if (project.environment) return null;
      const folder = review.worktreePath ?? project.path;
      const root = yield* findProofCheckout(runner, folder, review.target);
      if (root === null) return null;
      const files = stores.store.detail(review).diffFiles.map((file) => file.path);
      return { root, plan: planProof(root, files) };
    });

    const withFreshness = Effect.fn("ProofService.withFreshness")(function* (bundle: ProofBundle) {
      const now = yield* readTreeBinding(runner, bundle.binding.worktreePath);
      return {
        kind: "ready",
        bundle,
        freshness: proofFreshness(bundle.binding, now),
      } satisfies ReviewProof;
    });

    const read = Effect.fn("ProofService.read")(function* (id: ReviewId) {
      const bundle = readBundle(id);
      if (bundle) {
        const proof = yield* withFreshness(bundle);
        refreshVerdict(stores, id, proof);
        return proof;
      }
      const found = yield* locate(id);
      if (!found) return { kind: "unavailable", reason: "not-checked-out" } satisfies ReviewProof;
      return found.plan.kind === "checks"
        ? ({ kind: "not-run" } satisfies ReviewProof)
        : found.plan;
    });

    const execute = Effect.fn("ProofService.execute")(function* (
      started: ProofBundle,
      previewUrl?: string,
    ) {
      // Checks wait for a free slot, so bind them to the code they are about to run on.
      const binding =
        (yield* readTreeBinding(runner, started.binding.worktreePath)) ?? started.binding;
      let bundle = { ...started, binding };
      const update = (index: number, change: Partial<ProofCheck>) => {
        bundle = {
          ...bundle,
          checks: bundle.checks.map((check, at) =>
            at === index ? { ...check, ...change } : check,
          ),
        };
        writeBundle(bundle);
      };
      const { reviewId } = started;
      for (const [index, check] of started.checks.entries()) {
        update(index, { status: "running" });
        announce(reviewId, { kind: "ready", bundle, freshness: { kind: "current" } });
        update(index, yield* runCheck(binding.worktreePath, check));
      }
      if (previewUrl && browser) {
        const proof = yield* Effect.tryPromise(() =>
          captureBrowserProof({ ...browser, url: previewUrl }),
        ).pipe(Effect.result);
        if (proof._tag === "Success") bundle = { ...bundle, browserProof: proof.success };
        else yield* Effect.logWarning("Browser proof capture failed", proof.failure);
      }
      bundle = {
        ...bundle,
        status:
          (!previewUrl || bundle.browserProof !== undefined) &&
          bundle.checks.every((check) => check.status === "passed")
            ? "passed"
            : "failed",
        completedAt: new Date().toISOString(),
      };
      // A completed bundle must be rerunnable immediately, even while Git is slow.
      const proof = yield* withFreshness(bundle);
      writeBundle(bundle);
      announce(reviewId, proof);
    });

    const run = Effect.fn("ProofService.run")(function* (id: ReviewId, previewUrl?: string) {
      if (
        previewUrl !== undefined &&
        (!browser ||
          !URL.canParse(previewUrl) ||
          !["https:", "http:"].includes(new URL(previewUrl).protocol))
      )
        return yield* reviewError("Browser proof requires an HTTP or HTTPS preview URL.");
      const current = readBundle(id);
      if (current && running.has(id)) return yield* withFreshness(current);
      const found = yield* locate(id);
      if (!found) return yield* reviewError("Check out this commit to run its checks.");
      if (found.plan.kind !== "checks")
        return yield* reviewError(
          found.plan.reason === "no-dependencies"
            ? "Install the project's dependencies first."
            : "This project has no typecheck, lint or test command.",
        );
      const binding = yield* readTreeBinding(runner, found.root);
      if (!binding) return yield* reviewError("Could not read the Git state of this checkout.");
      if (running.has(id)) return yield* read(id);

      const bundle: ProofBundle = {
        reviewId: id,
        binding,
        status: "running",
        checks: found.plan.checks.map((check) => ({ ...check, status: "pending", excerpt: "" })),
        startedAt: new Date().toISOString(),
      };
      writeBundle(bundle);
      const proof: ReviewProof = { kind: "ready", bundle, freshness: { kind: "current" } };
      announce(id, proof);
      const fiber = yield* slots.withPermit(execute(bundle, previewUrl)).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            const latest = readBundle(id);
            if (latest) writeBundle(interrupted(latest));
          }),
        ),
        Effect.ensuring(Effect.sync(() => running.delete(id))),
        Effect.forkIn(scope),
      );
      running.set(id, fiber);
      return proof;
    });

    const cancel = Effect.fn("ProofService.cancel")(function* (id: ReviewId) {
      const fiber = running.get(id);
      if (fiber) yield* Fiber.interrupt(fiber);
    });

    return { read, run, cancel };
  });

export const layer = (
  runner: CommandRunner,
  runCheck: ProofRunner = runProofCheck,
  browser?: BrowserOptions,
) => Layer.effect(ProofService, make(runner, runCheck, browser));
