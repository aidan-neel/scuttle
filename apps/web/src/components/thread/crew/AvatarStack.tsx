import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { AnimatePresence, motion } from "motion/react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { spring } from "@/lib/motion.ts";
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
      <AnimatePresence initial={false}>
        {faces.slice(0, STACK_MAX).map((face, index) => (
          <motion.span
            key={face.id}
            layout="position"
            layoutDependency={index}
            initial={{ width: 0, opacity: 0, scale: 0.8 }}
            animate={{ width: "auto", opacity: 1, scale: 1 }}
            exit={{ width: 0, opacity: 0, scale: 0.8 }}
            transition={spring.snappy}
            className="relative flex justify-end"
            style={{ zIndex: STACK_MAX - index }}
          >
            <BotIdenticon
              avatar={face.avatar}
              seed={face.avatarSeed}
              size="sm"
              still
              ringed
              className={cn(index > 0 && "-ml-1")}
            />
          </motion.span>
        ))}
      </AnimatePresence>
    </span>
  );
}
