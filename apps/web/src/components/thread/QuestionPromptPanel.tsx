import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOut } from "@/lib/motion.ts";
import { QuestionWizard } from "./QuestionWizard.tsx";

interface QuestionPromptPanelProps {
  readonly approval: PendingApproval | null;
  readonly returnFocusId: string;
  readonly onRespond: (approvalId: string, input: RespondApprovalInput) => Promise<void>;
}

export function QuestionPromptPanel({
  approval,
  returnFocusId,
  onRespond,
}: QuestionPromptPanelProps) {
  const still = useReducedMotion() === true;
  return (
    <AnimatePresence initial={false} mode="wait">
      {approval !== null && (
        <motion.section
          key={approval.id}
          aria-label="Question from the agent"
          initial={still ? { opacity: 0 } : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={still ? { opacity: 0 } : { opacity: 0, y: 6 }}
          transition={{ duration: 0.16, ease: easeOut }}
          className="mx-3 rounded-t-card bg-panel/95 px-1.5 pt-1.5 pb-2 shadow-raised backdrop-blur-sm"
        >
          <QuestionWizard approval={approval} returnFocusId={returnFocusId} onRespond={onRespond} />
        </motion.section>
      )}
    </AnimatePresence>
  );
}
