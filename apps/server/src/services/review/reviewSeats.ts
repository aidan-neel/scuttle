import type { Database } from "bun:sqlite";
import {
  ModelSelection,
  type ProviderSnapshot,
  type ProviderUsageLimitSnapshot,
  type ReviewMode,
  type ReviewSeats,
  type ReviewTarget,
  reviewVendor,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { modelClass, pickModel } from "../modelStack/modelClasses.ts";
import { accountHeadroomPercent } from "../usage/limits/quotaPools.ts";

const MAX_REVIEWERS = 2;
const decodeSelection = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));

const vendorOf = (selection: ModelSelection): string =>
  reviewVendor(selection) ?? selection.providerKind;

interface SeatInput {
  /** A reviewer the user chose. It wins even when it shares the author's vendor. */
  readonly pinned: ModelSelection | null;
  readonly pinnedVerifier: ModelSelection | null;
  readonly authorVendor: string | null;
  readonly panel: ReadonlyArray<ModelSelection>;
  readonly mode: ReviewMode;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly limits: ReadonlyArray<ProviderUsageLimitSnapshot>;
}

const defaultSelection = (provider: ProviderSnapshot): ModelSelection | undefined => {
  const model =
    provider.defaultModel ||
    provider.models.find((item) => item.isDefault)?.slug ||
    provider.models[0]?.slug;
  return model ? { providerId: provider.id, providerKind: provider.kind, model } : undefined;
};

/** An account that serves several vendors can still supply an outside reviewer. */
const outsideSelection = (
  provider: ProviderSnapshot,
  avoid: ReadonlySet<string>,
): ModelSelection | undefined => {
  const usual = defaultSelection(provider);
  if (usual && !avoid.has(vendorOf(usual))) return usual;
  const models = provider.models.filter(
    (model) =>
      modelClass(model.slug) !== "fast" &&
      !avoid.has(
        vendorOf({ providerId: provider.id, providerKind: provider.kind, model: model.slug }),
      ),
  );
  return models.length > 0
    ? pickModel({ ...provider, models }, "strong", { effort: "medium" })
    : undefined;
};

/** Seats a review so no vendor grades its own work while another one is connected. */
export const pickReviewSeats = (input: SeatInput): ReviewSeats | undefined => {
  const { authorVendor, pinned } = input;
  const usable = input.providers.filter(
    (provider) =>
      provider.enabled && provider.status === "ready" && provider.kind !== "antigravity",
  );
  const withRoom = usable.filter(
    (provider) => accountHeadroomPercent(provider.id, input.limits) > 0,
  );
  const accounts = withRoom.length > 0 ? withRoom : usable;
  const outsider = (avoid: ReadonlySet<string>) =>
    accounts.map((provider) => outsideSelection(provider, avoid)).find(Boolean);

  const reviewers: ModelSelection[] = pinned ? [pinned] : [];
  const taken = new Set(authorVendor === null ? [] : [authorVendor]);
  if (!pinned && input.mode !== "spark") {
    for (const seat of input.panel) {
      if (reviewers.length === MAX_REVIEWERS) break;
      if (taken.has(vendorOf(seat))) continue;
      if (!accounts.some((provider) => provider.id === seat.providerId)) continue;
      reviewers.push(seat);
      taken.add(vendorOf(seat));
    }
  }
  if (reviewers.length === 0) {
    const first = outsider(taken) ?? accounts.map(defaultSelection).find(Boolean);
    if (!first) return undefined;
    reviewers.push(first);
  }

  const vendors = new Set(reviewers.map(vendorOf));
  const verifier =
    input.pinnedVerifier ??
    (pinned ? undefined : outsider(new Set([...taken, ...vendors]))) ??
    reviewers.at(-1);
  if (!verifier) return undefined;

  const independence =
    authorVendor === null
      ? "unknown-author"
      : vendors.has(authorVendor)
        ? "same-vendor"
        : "cross-vendor";
  return { authorVendor, reviewers, verifier, independence, pinned: pinned !== null };
};

/** The vendor whose model last worked in the checkout or branch under review. */
export const readAuthorVendor = (
  db: Database,
  input: {
    readonly projectId: ProjectId;
    readonly projectPath: string;
    readonly checkout: string;
    readonly target: ReviewTarget;
  },
): string | null => {
  const { target } = input;
  const branch =
    target.kind === "uncommitted"
      ? null
      : target.kind === "branch"
        ? target.headRef
        : target.headBranch;
  const folder = input.checkout === input.projectPath ? null : input.checkout;
  const row = db
    .query<
      { readonly model_selection_json: string },
      { $project: string; $branch: string | null; $folder: string | null }
    >(
      `SELECT turns.model_selection_json FROM turns
       JOIN threads ON threads.id = turns.thread_id
       WHERE threads.project_id = $project
         AND threads.environment_id IS NULL
         AND CASE WHEN $branch IS NOT NULL THEN threads.branch = $branch
                  ELSE threads.worktree_path IS $folder END
       ORDER BY turns.started_at DESC LIMIT 1`,
    )
    .get({ $project: input.projectId, $branch: branch, $folder: folder });
  const selection = decodeSelection(row?.model_selection_json);
  return Option.isSome(selection) ? vendorOf(selection.value) : null;
};
