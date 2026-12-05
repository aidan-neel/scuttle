import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { motion, useReducedMotion } from "motion/react";
import { easeOut } from "@/lib/motion.ts";
import { QuestionWizard } from "./QuestionWizard.tsx";

interface QuestionTakeoverProps {
  readonly approval: PendingApproval;
  readonly returnFocusId: string;
  readonly onRespond: (approvalId: string, input: RespondApprovalInput) => Promise<void>;
  readonly onStop?: (() => void) | undefined;
}

export function QuestionTakeover({
  approval,
  returnFocusId,
  onRespond,
  onStop,
}: QuestionTakeoverProps) {
  const still = useReducedMotion() === true;
  return (
    <motion.section
      aria-label="Question from the agent"
      initial={still ? { opacity: 0 } : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: easeOut }}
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
