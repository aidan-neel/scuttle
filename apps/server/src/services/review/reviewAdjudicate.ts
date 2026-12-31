import {
  type FindingAdjudication,
  type FindingAgreement,
  type FindingVote,
  type FindingVoter,
  type ReviewFinding,
  type ReviewProof,
  type ReviewVerdict,
  type DismissalPattern,
  MAX_RANKED_FINDINGS,
} from "@scuttle/contracts";
import { isDismissedNoise } from "./reviewDismissals.ts";

export const priority = { high: 4, medium: 3, low: 2, info: 1 };

const voterKey = (voter: FindingVoter): string => {
  switch (voter.kind) {
    case "model":
      return `model:${voter.vendor}`;
    case "detector":
      return "detector";
    case "check":
      return `check:${voter.check}`;
  }
};

const supports = (vote: FindingVote) => vote.stance === "flagged" || vote.stance === "confirmed";

const supporterCount = (votes: ReadonlyArray<FindingVote>) =>
  new Set(votes.filter(supports).map((vote) => voterKey(vote.voter))).size;

/** Two models from one vendor count once: they tend to be wrong together. */
export const agreementOf = (votes: ReadonlyArray<FindingVote>): FindingAgreement => {
  if (votes.some((vote) => vote.stance === "refuted")) return "dissent";
  return supporterCount(votes) >= 2 ? "consensus" : "single";
};

export const mergeVotes = (
  votes: ReadonlyArray<FindingVote>,
  more: ReadonlyArray<FindingVote>,
): FindingVote[] => {
  const seen = new Set(votes.map((vote) => `${voterKey(vote.voter)}:${vote.stance}`));
  return [...votes, ...more.filter((vote) => !seen.has(`${voterKey(vote.voter)}:${vote.stance}`))];
};

export const votesOf = (finding: ReviewFinding): ReadonlyArray<FindingVote> =>
  finding.adjudication?.votes ?? [];

export const withVotes = (
  finding: ReviewFinding,
  votes: ReadonlyArray<FindingVote>,
): ReviewFinding => ({
  ...finding,
  adjudication: {
    placement: finding.adjudication?.placement ?? "collapsed",
    agreement: agreementOf(votes),
    votes: [...votes],
  },
});

/** A claim the verifier refuted survives only when two independent voters raised it. */
export const isOverruled = (finding: ReviewFinding): boolean =>
  finding.verificationStatus === "refuted" && supporterCount(votesOf(finding)) < 2;

export const isSuppressed = (finding: ReviewFinding) =>
  finding.adjudication?.placement === "suppressed";

const isNit = (finding: ReviewFinding) =>
  priority[finding.severity] < priority.medium ||
  (finding.adjudication?.agreement === "dissent" && finding.severity !== "high");

const checkVotes = (finding: ReviewFinding, proof: ReviewProof): FindingVote[] => {
  if (proof.kind !== "ready" || proof.freshness.kind !== "current") return [];
  return proof.bundle.checks
    .filter((check) => check.status === "failed" && check.excerpt.includes(finding.filePath))
    .map((check) => ({
      voter: { kind: "check", check: check.kind },
      stance: "confirmed",
      note: check.command,
    }));
};

const placed = (
  finding: ReviewFinding,
  placement: FindingAdjudication["placement"],
): ReviewFinding => ({
  ...finding,
  adjudication: {
    agreement: finding.adjudication?.agreement ?? "single",
    votes: finding.adjudication?.votes ?? [],
    placement,
  },
});

/** Ranks open findings into one short list. Resolved ones keep the place they were settled in. */
export const adjudicate = (
  findings: ReadonlyArray<ReviewFinding>,
  context: { readonly patterns: ReadonlyArray<DismissalPattern>; readonly proof: ReviewProof },
): ReviewFinding[] => {
  const voted = findings.map((finding) => {
    const models = votesOf(finding).filter((vote) => vote.voter.kind !== "check");
    return withVotes(finding, mergeVotes(models, checkVotes(finding, context.proof)));
  });
  const strength = (finding: ReviewFinding) =>
    priority[finding.severity] * 10 +
    (finding.adjudication?.agreement === "consensus" ? 5 : 0) +
    (finding.verificationStatus === "verified" ? 2 : 0);
  const ranked = new Set(
    voted
      .filter(
        (finding) =>
          finding.state === "open" &&
          !isNit(finding) &&
          !isDismissedNoise(context.patterns, finding),
      )
      .toSorted((a, b) => strength(b) - strength(a))
      .slice(0, MAX_RANKED_FINDINGS)
      .map((finding) => finding.id),
  );
  return voted
    .map((finding) => {
      if (finding.state !== "open") return finding;
      if (ranked.has(finding.id)) return placed(finding, "ranked");
      return placed(
        finding,
        isDismissedNoise(context.patterns, finding) ? "suppressed" : "collapsed",
      );
    })
    .toSorted((a, b) => strength(b) - strength(a));
};

const checksOutcome = (proof: ReviewProof): ReviewVerdict["checks"] => {
  if (proof.kind !== "ready" || proof.freshness.kind !== "current") return "none";
  const { status } = proof.bundle;
  return status === "passed" || status === "failed" ? status : "none";
};

/** The models can block a change on their own. Only passing local checks can clear one. */
export const reviewVerdict = (
  findings: ReadonlyArray<ReviewFinding>,
  proof: ReviewProof,
): ReviewVerdict => {
  const open = findings.filter((finding) => finding.state === "open");
  const count = (placement: FindingAdjudication["placement"]) =>
    open.filter((finding) => finding.adjudication?.placement === placement).length;
  const checks = checksOutcome(proof);
  const ranked = count("ranked");
  const blocked = ranked > 0 || checks === "failed";
  return {
    outcome: blocked ? "needs-work" : checks === "passed" ? "ready" : "unproven",
    checks,
    ranked,
    collapsed: count("collapsed"),
    suppressed: count("suppressed"),
  };
};
