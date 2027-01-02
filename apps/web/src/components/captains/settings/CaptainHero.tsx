import { Popover } from "@base-ui/react/popover";
import { Smile as SmileIcon } from "@mynaui/icons-react";
import type { CaptainAvatar } from "@scuttle/contracts";
import { type BotAvatar, isBotColor } from "@scuttle/shared/botAvatar";
import { useState } from "react";
import { BotIdenticonPicker } from "@/components/ui/BotIdenticonPicker.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { cn } from "@/lib/utils";
import { CaptainMark } from "./CaptainMark.tsx";
import { type CaptainDraft, DESCRIPTION_MAX } from "./captainDraft.ts";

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

const QUIET_FIELD =
  "w-full rounded-control bg-transparent px-2 text-center caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint hover:bg-fg/3 focus-visible:bg-fg/4";

export function CaptainHero({
  draft: { name, description, avatar },
  savedName,
  onEdit,
}: {
  readonly draft: CaptainDraft;
  readonly savedName: string;
  readonly onEdit: (changes: Partial<CaptainDraft>) => void;
}) {
  const preset = presetOf(avatar);

  return (
    <div className="flex shrink-0 flex-col items-center px-8 pt-9 pb-4.5">
      <CaptainMark avatar={avatar} size="hero" />
      <input
        value={name}
        onChange={(event) => onEdit({ name: event.target.value })}
        placeholder={savedName}
        aria-label="Name"
        autoComplete="off"
        spellCheck={false}
        className={cn(
          QUIET_FIELD,
          "mt-3 py-0.5 text-[1.375rem] leading-7 font-semibold tracking-[-0.02em] text-fg",
        )}
      />
      <textarea
        value={description}
        onChange={(event) => onEdit({ description: event.target.value })}
        placeholder="What it looks after"
        aria-label="Description"
        rows={2}
        maxLength={DESCRIPTION_MAX}
        className={cn(
          QUIET_FIELD,
          "mt-0.5 field-sizing-content max-w-66 resize-none py-0.5 text-label text-pretty text-fg-muted",
        )}
      />
      <div className="mt-3 flex items-center gap-0.5">
        <BotIdenticonPicker
          value={preset}
          active={avatar.kind === "preset"}
          onChange={(next) => onEdit({ avatar: { kind: "preset", ...next } })}
          className="flex-nowrap"
        />
        <EmojiTile
          emoji={avatar.kind === "emoji" ? avatar.emoji : null}
          onPick={(emoji) => onEdit({ avatar: { kind: "emoji", emoji, color: preset.color } })}
        />
      </div>
    </div>
  );
}

function EmojiTile({
  emoji,
  onPick,
}: {
  readonly emoji: string | null;
  readonly onPick: (emoji: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  const change = (next: string) => {
    setText(next);
    if (!isOneEmoji(next.trim())) return;
    onPick(next.trim());
    setOpen(false);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setText("");
      }}
    >
      <Popover.Trigger
        aria-label="Emoji"
        aria-pressed={emoji !== null}
        className={cn(
          "grid size-8 cursor-pointer place-items-center rounded-[0.625rem] text-title leading-none text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:bg-fg/6 hover:text-fg focus-visible:shadow-focus data-popup-open:bg-fg/6",
          emoji !== null && "bg-fg/10",
        )}
      >
        {emoji ?? <Icon icon={SmileIcon} className="size-4.5" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-50 outline-none">
          <Popover.Popup aria-label="Emoji" className={cn(POPUP_SURFACE_CLASS, "w-44 p-1")}>
            <input
              type="text"
              value={text}
              aria-label="Paste an emoji"
              aria-invalid={text !== ""}
              placeholder="Paste an emoji"
              autoComplete="off"
              onChange={(event) => change(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && event.stopPropagation()}
              className={cn(
                "h-8 w-full rounded-control bg-(--wash) shadow-raised px-2.5 text-label outline-none placeholder:text-fg-faint",
                text === "" ? "text-fg" : "text-danger",
              )}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
