import type {
  ReviewProof,
  ReviewSummary,
  Thread,
  WorktreeSlot as ServerSlot,
} from "@scuttle/contracts";
import { CHECK_LABEL } from "@/components/reviews/proofModel.ts";
import { worktreeFolder, worktreeThreads } from "@/components/reviews/reviewThread.ts";
import { compareIsoDesc } from "@/lib/collections.ts";
import type { WorkProof, WorktreeSlot } from "./workSources.ts";

const MAX_PROOFS = 16;

export const slotFor = (
  thread: Thread | undefined,
  slots: ReadonlyArray<ServerSlot>,
): WorktreeSlot | null => {
  if (thread === undefined) return null;
  const held = slots.find(({ path }) => path === worktreeFolder(thread));
  return held === undefined ? null : { slot: held.slot, ports: [held.port] };
};

/** The latest review of each thread's worktree, newest first. */
export const latestReviews = (
  threads: ReadonlyArray<Thread>,
  reviews: ReadonlyArray<ReviewSummary>,
): ReadonlyMap<string, ReviewSummary> => {
  const newest = reviews.toSorted((a, b) => compareIsoDesc(a.createdAt, b.createdAt));
  const matched = worktreeThreads(threads).flatMap((thread) => {
    const review = newest.find(({ worktreePath }) => worktreePath === worktreeFolder(thread));
    return review === undefined ? [] : [[thread.id, review] as const];
  });
  return new Map(
    matched
      .toSorted(([, a], [, b]) => compareIsoDesc(a.createdAt, b.createdAt))
      .slice(0, MAX_PROOFS),
  );
};

/** Evidence that no longer covers the files on disk says nothing about them, so it shows nothing. */
export const workProof = (proof: ReviewProof | undefined): WorkProof | null => {
  if (proof?.kind !== "ready") return null;
  const { status, checks } = proof.bundle;
  if (status === "running") return { outcome: "running", label: "Running checks" };
  if (status === "interrupted" || proof.freshness.kind === "stale") return null;
  if (status === "passed") return { outcome: "passed", label: "Checks passed" };
  const failed = checks.filter(
    (check) => check.status === "failed" || check.status === "timed-out",
  );
  const [first] = failed;
  return {
    outcome: "failed",
    label:
      first !== undefined && failed.length === 1
        ? `${CHECK_LABEL[first.kind]} failed`
        : `${failed.length} checks failed`,
  };
};
