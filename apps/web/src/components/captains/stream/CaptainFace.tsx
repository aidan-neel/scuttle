import type { CaptainAvatar } from "@scuttle/contracts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { cn } from "@/lib/utils";

const SIZES = {
  sidebar: { box: "size-[1.125rem]", emoji: "text-[0.6875rem]" },
  header: { box: "size-6", emoji: "text-sm" },
} as const;

export function CaptainFace({
  avatar,
  size,
}: {
  readonly avatar: CaptainAvatar;
  readonly size: keyof typeof SIZES;
}) {
  const { box, emoji } = SIZES[size];

  switch (avatar.kind) {
    case "preset":
      return (
        <BotIdenticon avatar={avatar} size={size === "header" ? "md" : "row"} className={box} />
      );
    case "emoji":
      return (
        <span
          aria-hidden
          className={cn("grid shrink-0 place-items-center rounded-chip leading-none", box, emoji)}
          style={{ backgroundColor: avatar.color }}
        >
          {avatar.emoji}
        </span>
      );
    case "image":
      return (
        <img
          alt=""
          src={avatar.url}
          draggable={false}
          referrerPolicy="no-referrer"
          className={cn("shrink-0 rounded-chip object-cover", box)}
        />
      );
  }
}
