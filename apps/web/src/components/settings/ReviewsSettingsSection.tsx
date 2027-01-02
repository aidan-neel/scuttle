import { Skeleton } from "skullet/react";
import { LoadFailure } from "@/components/reviews/ReviewStates.tsx";
import { useReviewSettings } from "@/components/reviews/useReviews.ts";
import {
  AutoReviewGroup,
  ReviewModelsGroup,
  ReviewTriggersGroup,
} from "./reviews/AutoReviewGroups.tsx";
import { ReviewPostingGroup } from "./reviews/ReviewPostingGroup.tsx";
import { ReviewedProjectsGroup, ReviewScopeGroup } from "./reviews/ReviewScopeGroup.tsx";

function SettingsSkeleton() {
  return (
    <Skeleton loading label="Loading review settings">
      <div className="flex flex-col gap-9">
        {["h-36", "h-48", "h-64"].map((height) => (
          <div key={height} className="flex flex-col gap-2.5">
            <div skullet-block="" className="h-3.5 w-28 rounded-full" />
            <div skullet-block="" className={`${height} rounded-card`} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

export function ReviewsSettingsSection() {
  const { state, saveError, update } = useReviewSettings();

  if (state.kind === "loading") return <SettingsSkeleton />;
  if (state.kind === "error") {
    return (
      <LoadFailure
        title="Could not load review settings"
        message={state.message}
        onRetry={state.retry}
      />
    );
  }

  const group = { settings: state.value, onUpdate: update };

  return (
    <>
      {saveError !== null && (
        <p
          role="alert"
          className="sticky top-2 z-10 rounded-card bg-raised shadow-raised px-4 py-2.5 text-label text-danger"
        >
          {saveError}
        </p>
      )}
      <AutoReviewGroup {...group} />
      <ReviewModelsGroup {...group} />
      <ReviewTriggersGroup {...group} />
      <ReviewPostingGroup {...group} />
      <ReviewScopeGroup {...group} />
      <ReviewedProjectsGroup {...group} />
    </>
  );
}
