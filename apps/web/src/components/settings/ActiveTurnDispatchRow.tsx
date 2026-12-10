import type { PickerOption } from "@/components/ui/Picker.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { type ActiveTurnDispatch, writePreference } from "./preferences.ts";
import { PickerRow } from "./primitives.tsx";

const ACTIVE_DISPATCH_OPTIONS: ReadonlyArray<PickerOption<ActiveTurnDispatch>> = [
  { value: "steer", label: "Steer (default)" },
  { value: "queue", label: "Queue" },
];

export const activeDispatchDescription = (mode: ActiveTurnDispatch, isMac: boolean): string => {
  const flip = formatShortcut(isMac, ["alt"], "Enter");
  return mode === "steer"
    ? `New messages redirect the running turn. ${flip} queues one instead. Messages to a bot always wait for its turn, and ${flip} steers it.`
    : `New messages wait until the turn ends. ${flip} steers one instead.`;
};

export function ActiveTurnDispatchRow({
  value,
  isMac,
}: {
  readonly value: ActiveTurnDispatch;
  readonly isMac: boolean;
}) {
  return (
    <PickerRow
      title="While a turn is running"
      description={activeDispatchDescription(value, isMac)}
      value={value}
      options={ACTIVE_DISPATCH_OPTIONS}
      onValueChange={(next) => writePreference("activeTurnDispatch", next)}
    />
  );
}
