import { useAutoReviewCheck } from "@/components/reviews/AutoReviewBar.tsx";
import { OptionalModelPicker } from "@/components/reviews/OptionalModelPicker.tsx";
import {
  BUDGET_OPTIONS,
  MODE_DESCRIPTION,
  MODE_OPTIONS,
} from "@/components/reviews/reviewModel.ts";
import {
  normalizeMentionHandle,
  pollIntervalOptions,
} from "@/components/reviews/reviewSettingsPatch.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { cn } from "@/lib/utils.ts";
import { PickerRow, SettingsGroup, SettingsRow, SwitchRow, TextField } from "../primitives.tsx";
import { settingsGroupAnchor } from "../sections.ts";
import type { ReviewSettingsGroupProps } from "./types.ts";
import { useDraftText } from "./useDraftText.ts";

export function AutoReviewGroup({ settings, onUpdate }: ReviewSettingsGroupProps) {
  const { check, checking, result, error } = useAutoReviewCheck();
  const on = settings.autoReviewEnabled;

  return (
    <SettingsGroup title="Auto-Review" anchor={settingsGroupAnchor("reviews", "auto-review")}>
      <SwitchRow
        title="Turn Auto-Review On"
        checked={on}
        onCheckedChange={(autoReviewEnabled) => onUpdate({ autoReviewEnabled })}
      />
      <PickerRow
        title="Check for changes"
        value={String(settings.pollIntervalMinutes)}
        options={pollIntervalOptions(settings.pollIntervalMinutes)}
        disabled={!on}
        onValueChange={(minutes) => onUpdate({ pollIntervalMinutes: Number(minutes) })}
      />
      <SettingsRow
        title="Check now"
        description={
          <span role="status" className={cn(error !== null && "text-danger")}>
            {error ?? result}
          </span>
        }
        control={
          <Button
            morphWidth={false}
            disabled={checking}
            focusableWhenDisabled
            onClick={check}
            className="w-[4.5rem]"
          >
            {checking ? <DotSpinner variant="working" label="Checking" /> : "Check"}
          </Button>
        }
      />
    </SettingsGroup>
  );
}

export function ReviewModelsGroup({ settings, onUpdate }: ReviewSettingsGroupProps) {
  return (
    <SettingsGroup title="Mode and models" anchor={settingsGroupAnchor("reviews", "models")}>
      <SettingsRow
        title="Default mode"
        description={MODE_DESCRIPTION[settings.mode]}
        control={
          <SegmentedControl
            label="Default mode"
            value={settings.mode}
            options={MODE_OPTIONS}
            onValueChange={(mode) => onUpdate({ mode })}
          />
        }
      />
      <SettingsRow
        title="Depth budget"
        hint="How many model calls a review may spend looking for problems."
        control={
          <SegmentedControl
            label="Depth budget"
            value={settings.budget}
            options={BUDGET_OPTIONS}
            onValueChange={(budget) => onUpdate({ budget })}
          />
        }
      />
      <SettingsRow
        title="Review model"
        control={
          <OptionalModelPicker
            selection={settings.modelSelection}
            fallback="Default model"
            side="bottom"
            onChange={(modelSelection) => onUpdate({ modelSelection })}
          />
        }
      />
      <SettingsRow
        title="Verifier model"
        hint="Checks each finding before it is reported."
        control={
          <OptionalModelPicker
            selection={settings.verifierModelSelection}
            fallback="Same as review model"
            side="bottom"
            onChange={(verifierModelSelection) => onUpdate({ verifierModelSelection })}
          />
        }
      />
    </SettingsGroup>
  );
}

export function ReviewTriggersGroup({ settings, onUpdate }: ReviewSettingsGroupProps) {
  const { triggers } = settings;
  const handle = useDraftText(triggers.mentionHandle, (raw) => {
    const mentionHandle = normalizeMentionHandle(raw);
    if (mentionHandle !== null) onUpdate({ triggers: { mentionHandle } });
  });

  return (
    <SettingsGroup title="Triggers" anchor={settingsGroupAnchor("reviews", "triggers")}>
      <SwitchRow
        title="A pull request opens"
        checked={triggers.onPrOpened}
        onCheckedChange={(onPrOpened) => onUpdate({ triggers: { onPrOpened } })}
      />
      <SwitchRow
        title="New commits are pushed"
        checked={triggers.onNewCommits}
        onCheckedChange={(onNewCommits) => onUpdate({ triggers: { onNewCommits } })}
      />
      <SwitchRow
        title="A comment mentions the reviewer"
        checked={triggers.onMention}
        onCheckedChange={(onMention) => onUpdate({ triggers: { onMention } })}
      />
      {triggers.onMention && (
        <SettingsRow
          title="Mention handle"
          control={
            <div onBlur={handle.commit}>
              <TextField
                label="Mention handle"
                value={handle.value}
                onChange={handle.edit}
                onEnter={handle.commit}
                placeholder="@scuttle"
                mono={false}
                className="sm:w-44"
              />
            </div>
          }
        />
      )}
      <SwitchRow
        title="An agent finishes a turn"
        checked={triggers.onTurnComplete}
        onCheckedChange={(onTurnComplete) => onUpdate({ triggers: { onTurnComplete } })}
      />
      <SwitchRow
        title="Skip draft pull requests"
        checked={triggers.skipDrafts}
        onCheckedChange={(skipDrafts) => onUpdate({ triggers: { skipDrafts } })}
      />
    </SettingsGroup>
  );
}
