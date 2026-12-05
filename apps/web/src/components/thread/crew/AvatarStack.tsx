import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { cn } from "@/lib/utils.ts";

const STACK_MAX = 4;

export interface StackFace {
  readonly id: string;
  readonly avatar: BotAvatar;
  readonly avatarSeed: string;
}

export function AvatarStack({ faces }: { readonly faces: ReadonlyArray<StackFace> }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center">
      {faces.slice(0, STACK_MAX).map((face, index) => (
        <span
          key={face.id}
          className={cn("rounded-full", index > 0 && "-ml-1")}
          style={{ zIndex: STACK_MAX - index }}
        >
          <BotIdenticon avatar={face.avatar} seed={face.avatarSeed} size="sm" still />
        </span>
      ))}
    </span>
  );
}
