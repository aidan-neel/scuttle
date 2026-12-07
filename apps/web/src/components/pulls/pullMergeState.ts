import type { PrMergeMethod, PrSnapshot } from "@scuttle/contracts";

export type MergeFacts = Pick<
  PrSnapshot,
  "state" | "isDraft" | "mergeable" | "failedChecks" | "pendingChecks" | "headSha" | "baseBranch"
>;

export type MergeAvailability =
  | { readonly kind: "hidden" }
  | { readonly kind: "loading" }
  | { readonly kind: "blocked"; readonly title: string; readonly reason: string }
  | { readonly kind: "ready"; readonly auto: boolean; readonly headSha: string };

export const MERGE_METHODS: ReadonlyArray<{
  readonly value: PrMergeMethod;
  readonly label: string;
}> = [
  { value: "squash", label: "Squash" },
  { value: "merge", label: "Merge" },
  { value: "rebase", label: "Rebase" },
];

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export const mergeAvailability = (facts: MergeFacts | null): MergeAvailability => {
  if (facts === null) return { kind: "loading" };
  if (facts.state !== "open") return { kind: "hidden" };
  if (facts.isDraft) {
    return {
      kind: "blocked",
      title: "Draft",
      reason: "Mark this pull request ready for review before merging.",
    };
  }
  if (facts.mergeable === "conflicting") {
    return {
      kind: "blocked",
      title: "Merge conflicts",
      reason: `Resolve the conflicts with ${facts.baseBranch} before merging.`,
    };
  }
  if (facts.failedChecks > 0) {
    const checks = plural(facts.failedChecks, "1 check is", `${facts.failedChecks} checks are`);
    return {
      kind: "blocked",
      title: "Checks failing",
      reason: `${checks} failing. Fix them before merging.`,
    };
  }
  if (facts.headSha.length === 0) {
    return {
      kind: "blocked",
      title: "Head unknown",
      reason: "The forge did not report the head commit. Refresh and try again.",
    };
  }

  return { kind: "ready", auto: facts.pendingChecks > 0, headSha: facts.headSha };
};

export const mergeButtonLabel = (method: PrMergeMethod, auto: boolean): string => {
  if (auto) return "Merge when ready";
  if (method === "squash") return "Squash and merge";
  if (method === "rebase") return "Rebase and merge";

  return "Merge";
};
