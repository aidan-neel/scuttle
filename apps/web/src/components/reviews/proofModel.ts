import type { ProofCheck, ProofCheckKind, ReviewProof, TreeBinding } from "@scuttle/contracts";
import { formatElapsedSeconds } from "@/lib/format.ts";

export const CHECK_LABEL: Record<ProofCheckKind, string> = {
  typecheck: "Typecheck",
  lint: "Lint",
  test: "Tests",
};

type Unavailable = Extract<ReviewProof, { readonly kind: "unavailable" }>["reason"];

export const UNAVAILABLE_LABEL: Record<Unavailable, string> = {
  "not-checked-out": "This commit is not checked out here",
  "no-checks": "This project has no typecheck, lint or test command",
  "no-worktree": "The checkout for this review is gone",
  "no-dependencies": "Install this project's dependencies first",
};

/** Why saved evidence no longer covers the code on disk. Null while it does. */
export const staleWarning = (proof: ReviewProof): string | null => {
  if (proof.kind !== "ready" || proof.freshness.kind === "current") return null;
  switch (proof.freshness.reason) {
    case "commit":
      return "New commits since this proof";
    case "worktree":
      return "Files changed since this proof";
    case "missing":
      return "The checkout for this proof is gone";
  }
};

export const canRunProof = (proof: ReviewProof): boolean => {
  if (proof.kind === "unavailable") return false;
  if (proof.kind === "not-run") return true;
  return (
    proof.bundle.status !== "running" &&
    !(proof.freshness.kind === "stale" && proof.freshness.reason === "missing")
  );
};

export const checkResult = (check: ProofCheck): string => {
  const time = check.durationMs === undefined ? "" : formatElapsedSeconds(check.durationMs);
  switch (check.status) {
    case "pending":
      return "Waiting";
    case "running":
      return "Running";
    case "timed-out":
      return "Timed out";
    case "passed":
    case "failed":
      return check.exitCode === undefined ? time : `Exit ${check.exitCode}, ${time}`;
  }
};

export const bindingParts = (binding: TreeBinding) => ({
  sha: binding.headSha.slice(0, 7),
  branch: binding.branch,
  folder: binding.worktreePath.split(/[\\/]/).findLast((part) => part !== "") ?? "",
  dirty: binding.dirty,
});
