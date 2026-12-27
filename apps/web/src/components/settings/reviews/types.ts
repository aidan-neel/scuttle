import type { ReviewSettings, UpdateReviewSettingsInput } from "@scuttle/contracts";

export interface ReviewSettingsGroupProps {
  readonly settings: ReviewSettings;
  readonly onUpdate: (patch: UpdateReviewSettingsInput) => void;
}
