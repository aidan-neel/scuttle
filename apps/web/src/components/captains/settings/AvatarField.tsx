import type { CaptainAvatar } from "@scuttle/contracts";
import { type BotAvatar, isBotColor } from "@scuttle/shared/botAvatar";
import { useState } from "react";
import { BotIdenticonPicker } from "@/components/ui/BotIdenticonPicker.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { CommitField } from "./CommitField.tsx";

const KINDS = [
  { value: "preset", label: "Preset" },
  { value: "emoji", label: "Emoji" },
] as const;
type Kind = (typeof KINDS)[number]["value"];

const DEFAULT_PRESET: BotAvatar = { shape: "orb", color: "orange" };
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const isOneEmoji = (text: string) => EMOJI.test(text) && [...graphemes.segment(text)].length === 1;

const presetOf = (avatar: CaptainAvatar): BotAvatar => {
  if (avatar.kind === "preset") return { shape: avatar.shape, color: avatar.color };
  if (avatar.kind === "emoji" && isBotColor(avatar.color)) {
    return { ...DEFAULT_PRESET, color: avatar.color };
  }
  return DEFAULT_PRESET;
};

export function AvatarField({
  avatar,
  onChange,
}: {
  readonly avatar: CaptainAvatar;
  readonly onChange: (avatar: CaptainAvatar) => void;
}) {
  const [kind, setKind] = useState<Kind>(avatar.kind === "emoji" ? "emoji" : "preset");
  const preset = presetOf(avatar);

  const pickKind = (next: Kind) => {
    setKind(next);
    if (next === "preset" && avatar.kind === "emoji") onChange({ kind: "preset", ...preset });
  };

  return (
    <div className="flex w-74 max-w-full flex-col items-stretch gap-2">
      <SegmentedControl label="Avatar" value={kind} options={KINDS} onValueChange={pickKind} />
      {kind === "emoji" && (
        <CommitField
          label="Emoji"
          value={avatar.kind === "emoji" ? avatar.emoji : ""}
          accept={isOneEmoji}
          placeholder="Paste an emoji"
          onCommit={(emoji) => onChange({ kind: "emoji", emoji, color: preset.color })}
        />
      )}
      {(kind === "preset" || avatar.kind === "emoji") && (
        <BotIdenticonPicker
          value={preset}
          onChange={({ color }) =>
            onChange(
              kind === "emoji" && avatar.kind === "emoji"
                ? { ...avatar, color }
                : { kind: "preset", ...preset, color },
            )
          }
          className="justify-between"
        />
      )}
    </div>
  );
}
