import type { PrSnapshot } from "@scuttle/contracts";

export const describeConflict = ({ baseBranch }: PrSnapshot): string =>
  `the PR has merge conflicts with ${baseBranch}`;

/** Why green checks may not hold for an open PR once it is merged, apart from conflicts. */
export const staleBaseRisks = ({
  forge,
  base,
  baseBranch,
  mergeable,
}: PrSnapshot): ReadonlyArray<string> => [
  ...(base?.kind === "behind"
    ? [
        `the base is ${base.commits} ${base.commits === 1 ? "commit" : "commits"} behind ${baseBranch}`,
      ]
    : []),
  ...(base?.kind === "unknown"
    ? [`Scuttle could not check whether the base is behind ${baseBranch} (${base.reason})`]
    : []),
  ...(base !== undefined && forge === "github" && mergeable === "unknown"
    ? [`GitHub has not worked out yet whether it conflicts with ${baseBranch}`]
    : []),
];

export const mergeRisks = (snapshot: PrSnapshot): ReadonlyArray<string> => [
  ...(snapshot.mergeable === "conflicting" ? [describeConflict(snapshot)] : []),
  ...staleBaseRisks(snapshot),
];
