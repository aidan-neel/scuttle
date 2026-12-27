import { AnimatePresence, useReducedMotion } from "motion/react";
import { CardReveal } from "@/components/thread/ApprovalCard.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";

type IntroduceAction =
  | { readonly kind: "hidden" }
  | { readonly kind: "ready"; readonly busy: boolean; readonly onIntroduce: () => void };

interface AgentIntroProps {
  readonly purpose: string;
  readonly introduce: IntroduceAction;
}

/**
 * What an agent is for and its offer to introduce itself, shown until its first turn. Both leave
 * in one frame that fades, then closes. Reduced motion drops them in the commit that adds the
 * turn, so the turn lands once instead of moving again when a faded copy is removed.
 */
export function AgentIntro({ purpose, introduce }: AgentIntroProps) {
  const reduced = useReducedMotion() === true;
  const text = purpose.trim();
  const intro = introduce.kind === "ready" && (
    <>
      {text.length > 0 && (
        <p className="mt-1 max-w-[23.75rem] text-label text-balance text-fg-secondary">{text}</p>
      )}
      <button
        type="button"
        tabIndex={0}
        disabled={introduce.busy}
        onClick={introduce.onIntroduce}
        className="relative mt-1.5 cursor-pointer rounded-sm text-label text-fg-muted outline-none transition-colors hover:text-fg focus-visible:shadow-focus disabled:opacity-50"
      >
        {introduce.busy && (
          <span className="absolute inset-y-0 right-full mr-1.5 flex items-center">
            <DotSpinner variant="working" label="Starting introduction" />
          </span>
        )}
        Introduce
      </button>
    </>
  );
  if (reduced) return intro;

  return (
    <AnimatePresence initial={false}>
      {intro && (
        <CardReveal key="intro" inner="flex flex-col items-center">
          {intro}
        </CardReveal>
      )}
    </AnimatePresence>
  );
}
