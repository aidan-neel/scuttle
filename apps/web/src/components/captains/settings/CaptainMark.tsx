import type { CaptainAvatar } from "@scuttle/contracts";
import { isBotColor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { motifInk } from "@/components/ui/ditherPixels.ts";
import { cn } from "@/lib/utils";

const SIZES = {
  history: { bot: "sm", box: "size-4 text-[0.625rem]" },
  hero: { bot: "hero", box: "size-20 rounded-[1.25rem] text-[2.5rem]" },
} as const;

export function CaptainMark({
  avatar,
  size,
}: {
  readonly avatar: CaptainAvatar;
  readonly size: keyof typeof SIZES;
}) {
  const { bot, box } = SIZES[size];
  if (avatar.kind === "preset") return <BotIdenticon avatar={avatar} size={bot} />;
  if (avatar.kind === "image") {
    return (
      <img src={avatar.url} alt="" className={cn("shrink-0 rounded-chip object-cover", box)} />
    );
  }

  const ink = isBotColor(avatar.color) ? motifInk(avatar.color) : avatar.color;
  return (
    <span
      aria-hidden
      className={cn("grid shrink-0 place-items-center rounded-chip leading-none", box)}
      style={{ backgroundColor: `color-mix(in oklab, ${ink} 24%, transparent)` }}
    >
      {avatar.emoji}
    </span>
  );
}
