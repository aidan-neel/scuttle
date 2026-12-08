import type { DesktopReleaseTrack } from "@scuttle/contracts";
import { type SegmentOption, SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { SettingsRow } from "./primitives.tsx";

const TRACK_OPTIONS: ReadonlyArray<SegmentOption<DesktopReleaseTrack>> = [
  { value: "stable", label: "Stable", hint: "Official releases" },
  { value: "prerelease", label: "Beta", hint: "Includes pre-releases" },
];

const TRACK_DESCRIPTIONS: Record<DesktopReleaseTrack, string> = {
  stable: "Official releases only. Updates install in the app.",
  prerelease: "Includes beta pre-releases. Updates install in the app.",
};

export function ReleaseTrackRow({
  track,
  disabled,
  onTrackChange,
}: {
  readonly track: DesktopReleaseTrack;
  readonly disabled: boolean;
  readonly onTrackChange: (track: DesktopReleaseTrack) => void;
}) {
  return (
    <SettingsRow
      title="Release track"
      description={TRACK_DESCRIPTIONS[track]}
      control={
        <SegmentedControl
          label="Release track"
          value={track}
          options={TRACK_OPTIONS}
          disabled={disabled}
          onValueChange={(next) => {
            if (next !== track) onTrackChange(next);
          }}
          className="w-40"
        />
      }
    />
  );
}
