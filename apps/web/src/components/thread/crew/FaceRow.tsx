import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { AnimatePresence, motion } from "motion/react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";

const FACES_MAX = 4;

export interface RowFace {
  readonly id: string;
  readonly avatar: BotAvatar;
  readonly avatarSeed: string;
}

/** Borderless faces side by side with a 3px gap: without rings, overlapping faces would merge. */
export function FaceRow({
  faces,
  className,
}: {
  readonly faces: ReadonlyArray<RowFace>;
  readonly className?: string;
}) {
  return (
    <span aria-hidden data-face-row="" className={cn("flex shrink-0 items-center", className)}>
      <AnimatePresence initial={false}>
        {faces.slice(0, FACES_MAX).map((face, index) => (
          <motion.span
            key={face.id}
            layout="position"
            layoutDependency={index}
            initial={{ width: 0, opacity: 0, scale: 0.8 }}
            animate={{ width: "auto", opacity: 1, scale: 1 }}
            exit={{ width: 0, opacity: 0, scale: 0.8 }}
            transition={spring.snappy}
            className="flex overflow-x-clip"
          >
            <span className="flex pr-[3px]">
              <BotIdenticon avatar={face.avatar} seed={face.avatarSeed} size="sm" still />
            </span>
          </motion.span>
        ))}
      </AnimatePresence>
    </span>
  );
}
