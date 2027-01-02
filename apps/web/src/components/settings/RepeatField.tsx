import { useId, useState } from "react";
import { SegmentedControl, type SegmentOption } from "@/components/ui/SegmentedControl.tsx";
import { CRON_PRESETS, checkCron, splitCron } from "./schedulesModel.ts";

const CUSTOM = "custom";

const REPEAT_OPTIONS: ReadonlyArray<SegmentOption<string>> = [
  ...CRON_PRESETS.map(({ cron, label }) => ({ value: cron, label })),
  { value: CUSTOM, label: "Custom" },
];

const presetFor = (cron: string) => {
  const normalized = splitCron(cron).join(" ");
  return CRON_PRESETS.find((preset) => preset.cron === normalized)?.cron ?? CUSTOM;
};

export function RepeatField({
  cron,
  onChange,
}: {
  readonly cron: string;
  readonly onChange: (cron: string) => void;
}) {
  const [customPicked, setCustomPicked] = useState(false);
  const messageId = useId();
  const hint = checkCron(cron);
  const invalid = hint.kind === "invalid";

  const pick = (repeat: string) => {
    setCustomPicked(repeat === CUSTOM);
    if (repeat !== CUSTOM) onChange(repeat);
  };

  return (
    <div className="flex flex-col gap-2 pb-4">
      <SegmentedControl
        label="Repeat"
        size="grid"
        value={customPicked ? CUSTOM : presetFor(cron)}
        options={REPEAT_OPTIONS}
        onValueChange={pick}
      />
      <div className="flex h-9 items-center gap-3 rounded-control bg-fg/5 shadow-raised pr-3 transition-colors duration-(--dur-hover) focus-within:bg-fg/7 hover:bg-fg/7">
        <input
          type="text"
          value={cron}
          onChange={(event) => onChange(event.target.value)}
          aria-label="Cron expression"
          aria-invalid={invalid}
          aria-describedby={messageId}
          placeholder="m h dom mon dow"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent pl-3 font-mono text-label text-fg caret-fg outline-none placeholder:text-fg-faint"
        />
        {!invalid && (
          <span aria-hidden className="shrink-0 text-label text-fg-muted">
            {hint.summary}
          </span>
        )}
      </div>
      <p
        id={messageId}
        aria-live="polite"
        className={invalid ? "text-label text-pretty break-words text-danger" : "sr-only"}
      >
        {invalid ? hint.message : hint.summary}
      </p>
    </div>
  );
}
