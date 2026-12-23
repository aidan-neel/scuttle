import { SegmentedControl, type SegmentOption } from "@/components/ui/SegmentedControl.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { type ActiveTurnDispatch, writePreference } from "./preferences.ts";
import { SettingsRow } from "./primitives.tsx";

const ACTIVE_DISPATCH_OPTIONS: ReadonlyArray<SegmentOption<ActiveTurnDispatch>> = [
  { value: "steer", label: "Steer" },
  { value: "queue", label: "Queue" },
];

export const activeDispatchHint = (mode: ActiveTurnDispatch, isMac: boolean): string => {
  const flip = formatShortcut(isMac, ["alt"], "Enter");
  return mode === "steer"
    ? `New messages redirect the agent right away. ${flip} queues one instead.`
    : `New messages wait until the agent finishes. ${flip} steers one instead.`;
};

export function ActiveTurnDispatchRow({
  value,
  isMac,
}: {
  readonly value: ActiveTurnDispatch;
  readonly isMac: boolean;
}) {
  return (
    <SettingsRow
      title="Messages while an agent works"
      hint={activeDispatchHint(value, isMac)}
      control={
        <SegmentedControl
          label="Messages while an agent works"
          size="lg"
          value={value}
          options={ACTIVE_DISPATCH_OPTIONS}
          onValueChange={(next) => writePreference("activeTurnDispatch", next)}
        />
      }
    />
  );
}
