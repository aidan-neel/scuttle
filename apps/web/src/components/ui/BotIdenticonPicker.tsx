import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import {
  BOT_COLORS,
  BOT_SHAPES,
  type BotAvatar,
  isBotColor,
  isBotShape,
} from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { BOT_COLOR_SWATCHES, BOT_SHAPE_GEOMETRY } from "@/components/ui/botIdenticonShapes.ts";
import { cn } from "@/lib/utils";

const OPTION_CLASS =
  "relative grid cursor-pointer place-items-center rounded-full outline-none transition-[background-color,box-shadow] duration-(--dur-hover) focus-visible:shadow-(--shadow-focus)";

export const withShape = (avatar: BotAvatar, shape: unknown): BotAvatar =>
  isBotShape(shape) ? { ...avatar, shape } : avatar;

export const withColor = (avatar: BotAvatar, color: unknown): BotAvatar =>
  isBotColor(color) ? { ...avatar, color } : avatar;

export function BotIdenticonPreview({ avatar }: { readonly avatar: BotAvatar }) {
  return (
    <BotIdenticon
      avatar={avatar}
      size="hero"
      label={`${BOT_COLOR_SWATCHES[avatar.color].label} ${BOT_SHAPE_GEOMETRY[avatar.shape].label} Scuttlehead`}
    />
  );
}

interface BotIdenticonPickerProps {
  readonly value: BotAvatar;
  readonly onChange: (avatar: BotAvatar) => void;
  readonly className?: string | undefined;
}

export function BotIdenticonPicker({ value, onChange, className }: BotIdenticonPickerProps) {
  return (
    <div className={cn("@container w-full flex flex-col items-center gap-4", className)}>
      <RadioGroup
        aria-label="Scuttlehead shape"
        value={value.shape}
        onValueChange={(shape) => onChange(withShape(value, shape))}
        className="grid grid-cols-4 gap-1.5 @min-[16.5rem]:grid-cols-5 @min-[23.25rem]:grid-cols-7"
      >
        {BOT_SHAPES.map((shape) => (
          <Radio.Root
            key={shape}
            value={shape}
            aria-label={BOT_SHAPE_GEOMETRY[shape].label}
            data-bot-shape={shape}
            className={cn(
              OPTION_CLASS,
              "size-12 hover:bg-fg/6 data-[checked]:bg-fg/8 data-[checked]:shadow-[inset_0_0_0_1.5px_var(--color-fg-faint)]",
            )}
          >
            <BotIdenticon avatar={{ shape, color: value.color }} size="lg" className="size-9" />
          </Radio.Root>
        ))}
      </RadioGroup>

      <RadioGroup
        aria-label="Scuttlehead color"
        value={value.color}
        onValueChange={(color) => onChange(withColor(value, color))}
        className="grid grid-cols-6 gap-2 @min-[23.75rem]:grid-cols-12 @min-[23.75rem]:gap-1"
      >
        {BOT_COLORS.map((color) => (
          <Radio.Root
            key={color}
            value={color}
            aria-label={BOT_COLOR_SWATCHES[color].label}
            data-bot-color={color}
            className={cn(
              OPTION_CLASS,
              "size-7 data-[checked]:shadow-[0_0_0_2px_var(--color-dialog),0_0_0_3.5px_var(--color-fg-muted)]",
            )}
          >
            <span
              aria-hidden
              style={{ backgroundColor: BOT_COLOR_SWATCHES[color].body }}
              className="size-5.5 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)] transition-transform duration-(--dur-hover) hover:scale-110"
            />
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  );
}
