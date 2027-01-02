import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { type BotAvatar, isBotColor, isBotShape } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils";
import { BOT_DITHER_PALETTES, PICKER_BOT_COLORS } from "./ditherPixels.ts";

export const withShape = (avatar: BotAvatar, shape: unknown): BotAvatar =>
  isBotShape(shape) ? { ...avatar, shape } : avatar;

export const withColor = (avatar: BotAvatar, color: unknown): BotAvatar =>
  isBotColor(color) ? { ...avatar, color } : avatar;

export function BotIdenticonPreview({
  avatar,
  watching = true,
}: {
  readonly avatar: BotAvatar;
  readonly watching?: boolean;
}) {
  return (
    <BotIdenticon
      avatar={avatar}
      size="hero"
      watching={watching}
      label={`${BOT_DITHER_PALETTES[avatar.color].label} agent`}
    />
  );
}

interface BotIdenticonPickerProps {
  readonly value: BotAvatar;
  readonly onChange: (avatar: BotAvatar) => void;
  /** False while something other than one of these is chosen, so no color shows as picked. */
  readonly active?: boolean;
  readonly className?: string | undefined;
}

export function BotIdenticonPicker({
  value,
  onChange,
  active = true,
  className,
}: BotIdenticonPickerProps) {
  return (
    <RadioGroup
      aria-label="Agent color"
      value={active ? value.color : null}
      onValueChange={(color) => onChange(withColor(value, color))}
      className={cn("flex flex-wrap items-center justify-center gap-0.5", className)}
    >
      {PICKER_BOT_COLORS.map((color) => (
        <Tooltip key={color} content={BOT_DITHER_PALETTES[color].label} side="bottom">
          <Radio.Root
            value={color}
            aria-label={BOT_DITHER_PALETTES[color].label}
            data-bot-color={color}
            className="grid size-8 cursor-pointer place-items-center rounded-[0.625rem] outline-none transition-colors duration-(--dur-hover) hover:bg-fg/6 focus-visible:shadow-focus data-[checked]:bg-fg/10"
          >
            <BotIdenticon avatar={{ shape: value.shape, color }} size="row" />
          </Radio.Root>
        </Tooltip>
      ))}
    </RadioGroup>
  );
}
