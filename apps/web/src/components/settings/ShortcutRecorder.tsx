import { chordFromKeyboardEvent, formatKeyChordParts } from "@scuttle/shared/speech";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { Kbd } from "./primitives.tsx";

export function ShortcutRecorder({
  value,
  defaultValue,
  label,
  onChange,
}: {
  readonly value: string;
  readonly defaultValue: string;
  readonly label: string;
  readonly onChange: (chord: string) => void;
}) {
  const [recording, setRecording] = useState(false);

  return (
    <div data-shortcut-recorder="" className="flex items-center gap-1">
      {value !== defaultValue && !recording && (
        <Button variant="ghost" size="sm" onClick={() => onChange(defaultValue)}>
          Reset
        </Button>
      )}
      <Tooltip content={recording ? "Press Esc to cancel" : "Click to record shortcut"}>
        <button
          type="button"
          tabIndex={0}
          aria-label={`${label}: ${recording ? "recording" : formatKeyChordParts(value, IS_MAC).join(" ")}`}
          aria-pressed={recording}
          onClick={() => setRecording((current) => !current)}
          onBlur={() => setRecording(false)}
          onKeyDown={(event) => {
            if (!recording) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Escape") {
              setRecording(false);
              return;
            }
            const chord = chordFromKeyboardEvent(event, IS_MAC);
            if (chord === null) return;
            onChange(chord);
            setRecording(false);
          }}
          className={cn(
            "flex h-7 min-w-28 cursor-pointer items-center justify-center gap-1 rounded-control px-2 outline-none transition-[background-color,box-shadow] duration-(--dur-hover)",
            "focus-visible:shadow-focus",
            recording
              ? "bg-primary/10 shadow-[inset_0_0_0_1px_var(--color-primary)]"
              : "hover:bg-(--wash)",
          )}
        >
          {recording ? (
            <span className="text-label text-fg-secondary">Press keys…</span>
          ) : (
            formatKeyChordParts(value, IS_MAC).map((part) => <Kbd key={part}>{part}</Kbd>)
          )}
        </button>
      </Tooltip>
    </div>
  );
}
