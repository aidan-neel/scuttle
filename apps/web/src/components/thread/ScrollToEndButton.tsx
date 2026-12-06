import {
  ArrowDown as ArrowDownIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { ThreadTurn } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { RefObject } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { easeOut, spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { type PendingPermission, usePendingPermission } from "./usePendingPermission.ts";

// The raised fill is translucent, so the canvas paints under it in the button's own box.
const OPAQUE_FILL =
  "[background:linear-gradient(180deg,var(--button-top),var(--button-bottom)),var(--color-canvas)]";

// Fades the transcript out under and above the pill so its text never runs beside the button.
// The 0.5rem inset leaves the scrollbar thumb uncovered.
const CLEARANCE_BAND =
  "pointer-events-none absolute inset-x-2 bottom-0 h-24 bg-linear-to-t from-canvas from-45% to-transparent";

interface ScrollPillProps {
  readonly visible: boolean;
  readonly onClick: () => void;
  readonly permission: PendingPermission;
}

export function ScrollPill({ visible, onClick, permission }: ScrollPillProps) {
  const still = useReducedMotion() === true;
  const shown = visible || permission.outOfView;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center pb-3">
      <AnimatePresence>
        {shown && (
          <motion.div
            key="clearance"
            aria-hidden
            data-scroll-pill-clearance=""
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.16, ease: easeOut } }}
            exit={{ opacity: 0, transition: { duration: 0.14, ease: easeOut } }}
            className={CLEARANCE_BAND}
          />
        )}
        {shown && (
          <motion.div
            key="pill"
            initial={still ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: spring.snappy }}
            exit={
              still
                ? { opacity: 0, transition: { duration: 0.12 } }
                : { opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.14, ease: easeOut } }
            }
            className="pointer-events-auto relative rounded-chip bg-canvas"
          >
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={permission.outOfView ? permission.reveal : onClick}
              className={cn(OPAQUE_FILL, permission.outOfView && "text-input")}
            >
              <Icon icon={permission.outOfView ? QuestionCircleIcon : ArrowDownIcon} />
              {permission.outOfView ? "Input needed" : "Scroll to end"}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

interface ScrollToEndButtonProps {
  readonly visible: boolean;
  readonly onClick: () => void;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly unpin: () => void;
}

export function ScrollToEndButton({
  visible,
  onClick,
  scrollRef,
  turns,
  unpin,
}: ScrollToEndButtonProps) {
  const permission = usePendingPermission(scrollRef, turns, unpin);
  return <ScrollPill visible={visible} onClick={onClick} permission={permission} />;
}
