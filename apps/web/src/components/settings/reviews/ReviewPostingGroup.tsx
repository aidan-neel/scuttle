import { NumberField } from "@base-ui/react/number-field";
import { Minus as MinusIcon, Plus as PlusIcon } from "@mynaui/icons-react";
import { THRESHOLD_OPTIONS } from "@/components/reviews/reviewModel.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { SettingsGroup, SettingsRow, SwitchRow } from "../primitives.tsx";
import { settingsGroupAnchor } from "../sections.ts";
import type { ReviewSettingsGroupProps } from "./types.ts";

const MAX_COMMENTS = 50;

const STEP =
  "grid w-8 cursor-pointer place-items-center text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:text-fg data-disabled:cursor-default data-disabled:opacity-40";

function CommentLimit({
  value,
  onCommit,
}: {
  readonly value: number;
  readonly onCommit: (value: number) => void;
}) {
  return (
    <NumberField.Root
      key={value}
      defaultValue={value}
      min={0}
      max={MAX_COMMENTS}
      onValueCommitted={(next) => {
        if (next !== null && next !== value) onCommit(next);
      }}
    >
      <NumberField.Group className="flex h-8 items-stretch rounded-control bg-fg/7 shadow-raised focus-within:shadow-focus">
        <NumberField.Decrement aria-label="Fewer comments" className={STEP}>
          <Icon icon={MinusIcon} className="size-3.5" />
        </NumberField.Decrement>
        <NumberField.Input
          aria-label="Most inline comments"
          className="w-9 bg-transparent text-center text-label text-fg tabular-nums outline-none"
        />
        <NumberField.Increment aria-label="More comments" className={STEP}>
          <Icon icon={PlusIcon} className="size-3.5" />
        </NumberField.Increment>
      </NumberField.Group>
    </NumberField.Root>
  );
}

export function ReviewPostingGroup({ settings, onUpdate }: ReviewSettingsGroupProps) {
  const { posting } = settings;

  return (
    <SettingsGroup title="Pull request posting" anchor={settingsGroupAnchor("reviews", "posting")}>
      <SwitchRow
        title="Post results to the pull request"
        checked={posting.postResultsToPr}
        onCheckedChange={(postResultsToPr) => onUpdate({ posting: { postResultsToPr } })}
      />
      <SettingsRow
        title="Most inline comments"
        hint="The rest go in the summary comment."
        control={
          <CommentLimit
            value={posting.maxInlineComments}
            onCommit={(maxInlineComments) => onUpdate({ posting: { maxInlineComments } })}
          />
        }
      />
      <SettingsRow
        title="Fail the commit check at"
        hint="The lowest severity that fails the check on the commit."
        control={
          <SegmentedControl
            label="Fail the commit check at"
            value={posting.checkThreshold}
            options={THRESHOLD_OPTIONS}
            onValueChange={(checkThreshold) => onUpdate({ posting: { checkThreshold } })}
          />
        }
      />
    </SettingsGroup>
  );
}
