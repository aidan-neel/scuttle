import type { ReviewFinding, ReviewProof, ReviewSummary } from "@scuttle/contracts";
import type { ReviewId } from "@scuttle/shared/ids";
import { adjudicate, reviewVerdict } from "./reviewAdjudicate.ts";
import { executiveSummary, findingCounts } from "./reviewConsolidate.ts";
import type { makeDismissalStore } from "./reviewDismissals.ts";
import type { makeReviewStore } from "./reviewStore.ts";

interface VerdictStores {
  readonly store: ReturnType<typeof makeReviewStore>;
  readonly dismissals: ReturnType<typeof makeDismissalStore>;
}

/** Ranks findings and rules on the change with what the local checks currently prove. */
export const settleFindings = (
  { dismissals }: VerdictStores,
  review: ReviewSummary,
  findings: ReadonlyArray<ReviewFinding>,
  proof: ReviewProof,
) => {
  const ranked = adjudicate(findings, { patterns: dismissals.list(review.projectId), proof });
  const { filesReviewed, filesOmitted } = review.metrics;
  return {
    findings: ranked,
    review: {
      ...review,
      findingCounts: findingCounts(ranked),
      summary: executiveSummary(ranked, filesReviewed, filesOmitted),
      verdict: reviewVerdict(ranked, proof),
    },
  };
};

/** Re-rules on a finished review after its proof changed. Writes only when something moved. */
export const refreshVerdict = (stores: VerdictStores, id: ReviewId, proof: ReviewProof): void => {
  const review = stores.store.get(id);
  if (review?.status !== "passed" || !review.verdict) return;
  const before = stores.store.detail(review).findings;
  const settled = settleFindings(stores, review, before, proof);
  const known = new Map(before.map((finding) => [finding.id, finding]));
  const changed = settled.findings.filter(
    (finding) => !Bun.deepEquals(finding, known.get(finding.id)),
  );
  if (changed.length === 0 && Bun.deepEquals(settled.review, review)) return;
  stores.store.save(settled.review, changed);
};
