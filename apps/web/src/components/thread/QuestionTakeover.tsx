import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { motion, useIsPresent } from "motion/react";
import {
  isValidElement,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { crossfade } from "@/lib/motion.ts";
import { useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { QuestionWizard } from "./QuestionWizard.tsx";

export function useComposerTakeover(
  form: RefObject<HTMLElement | null>,
  input: RefObject<HTMLElement | null>,
  takeover: ReactNode,
) {
  const takenOver = takeover !== null;
  const [shown, setShown] = useState(takenOver);
  const [bodyLeaving, setBodyLeaving] = useState(false);
  const wasTakenOver = useRef(takenOver);
  if (shown !== takenOver) {
    setShown(takenOver);
    setBodyLeaving(takenOver);
  }
  useMeasuredHeight(form, { morphKey: isValidElement(takeover) ? takeover.key : null });

  useEffect(() => {
    const released = wasTakenOver.current && !takenOver;
    wasTakenOver.current = takenOver;
    const active = document.activeElement;
    const stranded = active === document.body || active?.closest("[data-question-panel]") != null;
    if (released && stranded) input.current?.focus({ preventScroll: true });
  }, [takenOver, input]);

  return {
    bodyLeaving,
    bodyFade: {
      initial: false,
      animate: { opacity: takenOver ? 0 : 1 },
      transition: crossfade,
      onAnimationComplete: () => setBodyLeaving(false),
    },
  } as const;
}

interface QuestionTakeoverProps {
  readonly ref?: Ref<HTMLElement>;
  readonly approval: PendingApproval;
  readonly returnFocusId: string;
  readonly onRespond: (approvalId: string, input: RespondApprovalInput) => Promise<void>;
  readonly onStop?: (() => void) | undefined;
}

export function QuestionTakeover({
  ref,
  approval,
  returnFocusId,
  onRespond,
  onStop,
}: QuestionTakeoverProps) {
  const present = useIsPresent();
  return (
    <motion.section
      ref={ref}
      aria-label="Question from the agent"
      inert={!present}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: crossfade }}
      transition={crossfade}
      className="flex min-h-0 flex-col"
    >
      <QuestionWizard
        approval={approval}
        returnFocusId={returnFocusId}
        onRespond={onRespond}
        onStop={onStop}
      />
    </motion.section>
  );
}
