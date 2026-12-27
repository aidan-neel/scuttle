import type { ReviewMode } from "@scuttle/contracts";
import { ChoiceList } from "@/components/ui/ChoiceList.tsx";
import { MODE_DESCRIPTION, MODE_LABEL, REVIEW_MODES } from "./reviewModel.ts";

const OPTIONS = REVIEW_MODES.map((mode) => ({
  value: mode,
  name: MODE_LABEL[mode],
  description: MODE_DESCRIPTION[mode],
}));

export function ModeChoice({
  value,
  onChange,
}: {
  readonly value: ReviewMode;
  readonly onChange: (mode: ReviewMode) => void;
}) {
  return (
    <ChoiceList
      label="Mode"
      value={value}
      options={OPTIONS}
      onValueChange={onChange}
      nameClassName="w-10"
    />
  );
}
