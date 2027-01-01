import {
  MAX_RANKED_FINDINGS,
  type FindingVote,
  type ModelSelection,
  type ProviderKind,
  type ReviewFinding,
  type ReviewSummary,
  reviewVendor,
} from "@scuttle/contracts";
import { SEVERITY_ORDER } from "@/components/reviews/reviewModel.ts";
import { PROVIDER_META } from "@/components/settings/usage/usageFormat.ts";

export interface FindingReviewer {
  /** What a vote is matched on. Two harnesses can run models from one vendor. */
  readonly vendor: string;
  readonly brand: ProviderKind;
}

const reviewerOf = (selection: ModelSelection): FindingReviewer => ({
  vendor: reviewVendor(selection) ?? selection.providerKind,
  brand: selection.providerKind,
});

const votesOf = (finding: ReviewFinding): ReadonlyArray<FindingVote> =>
  finding.adjudication?.votes ?? [];

/** The seats in the order they were picked, or whoever voted when a review kept no seats. */
export const findingReviewers = (
  review: Pick<ReviewSummary, "seats">,
  findings: ReadonlyArray<ReviewFinding>,
): ReadonlyArray<FindingReviewer> => {
  const selections =
    review.seats?.reviewers ??
    findings.flatMap((finding) =>
      votesOf(finding).flatMap(({ voter }) => (voter.kind === "model" ? [voter.selection] : [])),
    );
  const byVendor = new Map<string, FindingReviewer>();
  for (const reviewer of selections.map(reviewerOf)) {
    if (!byVendor.has(reviewer.vendor)) byVendor.set(reviewer.vendor, reviewer);
  }
  return [...byVendor.values()];
};

const backs = ({ stance }: FindingVote) => stance === "flagged" || stance === "confirmed";

export const backsFinding = (finding: ReviewFinding, reviewer: FindingReviewer): boolean =>
  votesOf(finding).some(
    (vote) => backs(vote) && vote.voter.kind === "model" && vote.voter.vendor === reviewer.vendor,
  );

const voteCount = (finding: ReviewFinding, reviewers: ReadonlyArray<FindingReviewer>) =>
  reviewers.filter((reviewer) => backsFinding(finding, reviewer)).length;

const NAMES = new Intl.ListFormat("en-GB", { type: "conjunction" });

export const reviewerNames = (reviewers: ReadonlyArray<FindingReviewer>): string =>
  NAMES.format(reviewers.map(({ brand }) => PROVIDER_META[brand].label));

/** `Claude Code and Codex agree`, `Only Codex agrees` */
export const agreementLabel = (
  finding: ReviewFinding,
  reviewers: ReadonlyArray<FindingReviewer>,
): string => {
  const backing = reviewers.filter((reviewer) => backsFinding(finding, reviewer));
  if (backing.length === 0) return "No reviewer agrees";
  const names = reviewerNames(backing);
  return backing.length === 1 ? `Only ${names} agrees` : `${names} agree`;
};

/** Open findings worth showing, by severity and then by how many reviewers back them. */
export const sortedFindings = (
  findings: ReadonlyArray<ReviewFinding>,
  reviewers: ReadonlyArray<FindingReviewer>,
): ReadonlyArray<ReviewFinding> =>
  findings
    .filter(
      (finding) => finding.state === "open" && finding.adjudication?.placement !== "suppressed",
    )
    .toSorted(
      (a, b) =>
        SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
        voteCount(b, reviewers) - voteCount(a, reviewers),
    );

export const FINDING_LIMIT = MAX_RANKED_FINDINGS;
