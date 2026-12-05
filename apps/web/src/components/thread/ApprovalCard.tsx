import { QuestionCircle as QuestionCircleIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import {
  AnimatePresence,
  animate,
  motion,
  PresenceContext,
  useIsPresent,
  usePresence,
  useReducedMotion,
} from "motion/react";
import { type ReactNode, use, useLayoutEffect, useRef, useState } from "react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { crossfade, settleSpring, useHeightReveal } from "@/lib/motion.ts";
import { useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils.ts";
import { useApprovalFocusReturn } from "./approvalFocus.ts";
import { MarkdownView } from "./MarkdownView.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { ResolvedQuestionCard } from "./ResolvedQuestionCard.tsx";

interface PermissionPromptProps {
  readonly approval: PendingApproval;
  readonly onRespond: (input: RespondApprovalInput) => Promise<void>;
}

interface ApprovalCardProps extends PermissionPromptProps {
  /** The composer that takes focus back once the last card here is answered. */
  readonly returnFocusId: string;
}

const approvalTitle = (approval: PendingApproval) =>
  approval.title === "Approve ExitPlanMode" ? "Approve plan" : approval.title;

/**
 * Where a permission card sits decides how its spacing rides inside the reveal: a negative margin
 * cancels the gap its container adds at once, and padding inside the clip opens it over time.
 */
const REVEAL_GAP = {
  turn: { outer: "-mt-4 mb-0", inner: "py-4" },
  list: { outer: "-mt-8", inner: "pt-8" },
} as const;

type RevealGap = keyof typeof REVEAL_GAP;

/** Clips only while it moves, so the card's shadow and focus ring show once it has opened. */
const revealCard = (reveal: ReturnType<typeof useHeightReveal>) =>
  ({
    initial: { ...reveal.initial, overflowY: "clip" },
    animate: { ...reveal.animate, transitionEnd: { overflowY: "visible" } },
    exit: { ...reveal.exit, overflowY: "clip" },
    transition: reveal.transition,
  }) as const;

/** The frame a teammate asks through, the same for the Lead and for each worker. */
export const ASK_CARD = "rounded-composer border border-edge bg-panel p-1";

/** Who asks and what they need, over the ask itself. */
export function AskHeader({
  face,
  children,
}: {
  readonly face: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 px-2.5 pt-2.5">
      {face}
      <p className="min-w-0 truncate text-label text-fg-muted">{children}</p>
    </div>
  );
}

interface CardRevealProps {
  /** Spacing outside the clip, such as a negative margin that cancels its container's gap. */
  readonly outer?: string;
  /** Spacing inside the clip, which opens and closes with the card. */
  readonly inner: string;
  readonly children: ReactNode;
}

const FRAME_STYLES = ["height", "opacity", "overflow-y"] as const;

/** A card asked again while it closed opens back from the height it had reached. */
const reopenFrame = (element: HTMLElement) => {
  if (element.style.height === "") return;
  const from = element.getBoundingClientRect().height;
  element.style.height = "";
  const to = element.getBoundingClientRect().height;
  element.style.height = `${from}px`;
  const reopening = animate(element, { height: [from, to], opacity: 1 }, settleSpring(to - from));
  void reopening.then(() => {
    for (const style of FRAME_STYLES) element.style.removeProperty(style);
  });

  return () => reopening.stop();
};

/**
 * The card's height springs at a pace set by how far it travels, so a tall card moves the rows
 * below it as gently as a short one. A leaving card closes its frame from the height it last
 * painted at, keeping its last content in view, and never lays out collapsed first: Chromium's
 * scroll anchoring would shift the transcript in that pass.
 */
function PacedCardReveal({ outer, inner, children }: CardRevealProps) {
  const [present, safeToRemove] = usePresence();
  const [opens] = useState(use(PresenceContext)?.initial !== false);
  const frame = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useMeasuredHeight(box, { fromZero: opens });

  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null) return;
    if (present) return reopenFrame(element);
    const from = element.getBoundingClientRect().height;
    if (from < 0.5) {
      // AnimatePresence starts waiting on this exit in its own layout effect, after this one.
      queueMicrotask(safeToRemove);
      return;
    }
    element.style.overflowY = "clip";
    const closing = animate(element, { height: [from, 0], opacity: 0 }, settleSpring(from));
    void closing.then(safeToRemove);

    return () => closing.stop();
  }, [present, safeToRemove]);

  return (
    <div ref={frame} data-leaving={present ? undefined : ""} inert={!present} className={outer}>
      <motion.div
        ref={box}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={crossfade}
      >
        <div className={inner}>{children}</div>
      </motion.div>
    </div>
  );
}

function FadedCardReveal({ outer, inner, children }: CardRevealProps) {
  const present = useIsPresent();
  const reveal = useHeightReveal();

  return (
    <motion.div
      data-leaving={present ? undefined : ""}
      inert={!present}
      {...revealCard(reveal)}
      className={outer}
    >
      <div className={inner}>{children}</div>
    </motion.div>
  );
}

/** Opens a tall card inside an AnimatePresence and closes it with its controls inert. */
export function CardReveal(props: CardRevealProps) {
  return useReducedMotion() === true ? (
    <FadedCardReveal {...props} />
  ) : (
    <PacedCardReveal {...props} />
  );
}

/**
 * A question answers into a receipt in place. A permission is rendered only while pending, by an
 * AnimatePresence around the list it sits in, so answering it closes the card.
 */
export function ApprovalCard({
  approval,
  returnFocusId,
  onRespond,
  gap = "turn",
}: ApprovalCardProps & { readonly gap?: RevealGap }) {
  const reveal = useHeightReveal();
  const lead = use(LeadIdentityContext);
  if (isQuestionApproval(approval)) {
    return (
      <AnimatePresence initial={false}>
        {approval.status === "resolved" && (
          <motion.div key="receipt" {...reveal} className="mb-0 overflow-y-clip">
            <div className="pb-3">
              <ResolvedQuestionCard approval={approval} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  if (lead === null) {
    return (
      <CardReveal outer={REVEAL_GAP[gap].outer} inner={REVEAL_GAP[gap].inner}>
        <PermissionCard
          variant="turn"
          approval={approval}
          returnFocusId={returnFocusId}
          onRespond={onRespond}
        />
      </CardReveal>
    );
  }

  return (
    <CardReveal outer={REVEAL_GAP[gap].outer} inner={REVEAL_GAP[gap].inner}>
      <div className={cn(ASK_CARD, "max-w-[35rem]")}>
        <AskHeader face={lead.face}>
          <span className="font-medium text-fg-secondary">{lead.name}</span> needs your approval
        </AskHeader>
        <div className="px-2.5 pt-2 pb-2.5">
          <PermissionCard
            variant="lead"
            asker={lead.name}
            approval={approval}
            returnFocusId={returnFocusId}
            onRespond={onRespond}
          />
        </div>
      </div>
    </CardReveal>
  );
}

type PermissionCardProps = ApprovalCardProps &
  ({ readonly variant: "turn" } | { readonly variant: "lead" | "crew"; readonly asker: string });

export function PermissionCard(props: PermissionCardProps) {
  const { approval, returnFocusId, onRespond } = props;
  const { cardRef, respond } = useApprovalFocusReturn(returnFocusId, onRespond);
  const title = approvalTitle(approval);
  const turn = props.variant === "turn";
  const label = turn ? `Input needed: ${title}` : `${props.asker} needs approval: ${title}`;

  return (
    <div
      ref={cardRef}
      data-approval-id={props.variant === "crew" ? undefined : approval.id}
      data-permission-card=""
      role="group"
      aria-label={label}
      tabIndex={-1}
      className={cn(
        "outline-none focus-visible:shadow-focus",
        turn ? "rounded-card bg-panel p-4 shadow-raised" : "rounded-control",
      )}
    >
      <div className="flex items-start gap-2.5">
        {turn && (
          <Icon icon={QuestionCircleIcon} className="mt-0.5 size-[1.0625rem] shrink-0 text-input" />
        )}
        <PermissionPrompt approval={approval} onRespond={respond} />
      </div>
    </div>
  );
}

const optionVariant = (optionId: string, index: number) => {
  if (optionId === "decline" || optionId.startsWith("reject")) return "destructive";
  return index === 0 ? "primary" : "secondary";
};

export function PermissionPrompt({ approval, onRespond }: PermissionPromptProps) {
  const title = approvalTitle(approval);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (optionId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void onRespond({ optionId })
      .catch((cause: unknown) => setError(describeApiError(cause, "Could not send your answer.")))
      .finally(() => setBusy(false));
  };

  return (
    <div className="min-w-0 flex-1 space-y-2">
      <div className="text-body font-medium text-fg">{title}</div>
      {approval.description &&
        (title === "Approve plan" ? (
          <MarkdownView content={approval.description} />
        ) : (
          <p className="whitespace-pre-line text-label text-fg-secondary">{approval.description}</p>
        ))}
      {approval.command && (
        <pre className="overflow-x-auto rounded-control bg-chrome px-3 py-2 font-mono text-[0.8125rem] text-fg-secondary">
          {approval.command}
        </pre>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {approval.options.map((option, index) => (
          <Button
            key={option.id}
            variant={optionVariant(option.id, index)}
            size="md"
            disabled={busy}
            onClick={() => pick(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {error !== null && (
        <p role="alert" className="text-label text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
