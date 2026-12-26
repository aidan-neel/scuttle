import { SearchCheck as SearchCheckIcon } from "@mynaui/icons-react";
import { useNavigate } from "@tanstack/react-router";
import type { PullRequestEntry } from "@/components/pulls/pullRequestGroups.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { pullRequestTarget } from "./newReviewDraft.ts";
import { useReviewStore, useReviewTask } from "./useReviews.ts";

export function ReviewPullRequestButton({ entry }: { readonly entry: PullRequestEntry }) {
  const store = useReviewStore();
  const navigate = useNavigate();
  const { pending, error, run } = useReviewTask();
  const starting = pending !== null;

  const start = () =>
    void run("review", "Could not start the review.", async () => {
      const review = await store.create({
        projectId: entry.projectId,
        target: pullRequestTarget(entry),
        trigger: "manual",
      });
      await navigate({ to: "/reviews", search: { review: review.id } });
    });

  return (
    <>
      {error !== null && (
        <span role="alert" title={error} className="min-w-0 truncate text-label text-danger">
          {error}
        </span>
      )}
      <Button disabled={starting} onClick={start} className="mr-1">
        {starting ? (
          <DotSpinner variant="working" label="Starting" />
        ) : (
          <Icon icon={SearchCheckIcon} className="text-fg-secondary" />
        )}
        Review
      </Button>
    </>
  );
}
