import { type MotionValue, motion, useTransform } from "motion/react";
import type { ReactNode, Ref } from "react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { cn } from "@/lib/utils.ts";
import { RailToggle } from "./RailToggle.tsx";

// Beside a docked rail the header clears only what the rail leaves uncovered of the window controls.
// Under a floating one it ends where the rail starts. Both follow the rail's slide: --rail-gap is
// the room a docked rail has taken so far, and --rail-shown runs from 0 to 1.
const INSET = {
  title:
    "md:pr-[calc(1rem+max(0px,var(--desktop-controls-inset)-var(--rail-gap,0px)))] md:@max-[81.25rem]/panels:pr-[calc(1rem+var(--desktop-controls-inset)+var(--rail-shown,0)*max(0px,0.5rem+var(--rail-fit,0px)-var(--desktop-controls-inset)))]",
  floating:
    "md:pr-[calc(0.75rem+max(0px,var(--desktop-controls-inset)-var(--rail-gap,0px)))] md:@max-[81.25rem]/panels:pr-[calc(0.75rem+var(--desktop-controls-inset)+var(--rail-shown,0)*max(0px,0.5rem+var(--rail-fit,0px)-var(--desktop-controls-inset)))]",
} as const;

export function ConversationHeader({
  conversationX,
  toggleRef,
  titleSlot,
  menu,
}: {
  readonly conversationX: MotionValue<number>;
  readonly toggleRef: Ref<HTMLButtonElement>;
  readonly titleSlot: ReactNode | undefined;
  readonly menu: ReactNode;
}) {
  // The conversation glides under a header that stays with its panel.
  const x = useTransform(conversationX, (offset) => -offset);
  const actions = (
    <>
      <RailToggle ref={toggleRef} />
      {menu}
    </>
  );

  if (titleSlot === undefined) {
    return (
      <motion.header
        data-crew-rail-header=""
        style={{ x }}
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-3 pt-2.5",
          INSET.floating,
        )}
      >
        <div className="pointer-events-auto">
          <ExpandSidebarButton />
        </div>
        <div className="desktop-no-drag pointer-events-auto flex items-center gap-1">{actions}</div>
      </motion.header>
    );
  }

  return (
    <motion.header
      data-crew-rail-header=""
      style={{ x }}
      className={cn("desktop-drag flex h-12 shrink-0 items-center gap-2.5 px-4", INSET.title)}
    >
      <ExpandSidebarButton />
      <div className="flex min-w-0 flex-1 items-center gap-2.5">{titleSlot}</div>
      <div className="desktop-no-drag ml-auto flex shrink-0 items-center gap-1">{actions}</div>
    </motion.header>
  );
}
