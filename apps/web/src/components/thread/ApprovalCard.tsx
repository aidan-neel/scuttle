import { Shield as ShieldIcon } from "@mynaui/icons-react";
import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import {
  AnimatePresence,
  type AnimationPlaybackControls,
  animate,
  PresenceContext,
  usePresence,
  useReducedMotion,
} from "motion/react";
import { type ReactNode, use, useEffectEvent, useLayoutEffect, useRef } from "react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cardTravel, crossfade } from "@/lib/motion.ts";
import { closeHeight, HoldEndContext, useReportHeightStep } from "@/lib/useMeasuredHeight.ts";
import { PermissionBody, permissionLabel } from "./PermissionBody.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { ResolvedQuestionCard } from "./ResolvedQuestionCard.tsx";

interface ApprovalCardProps {
  readonly approval: PendingApproval;
  readonly onRespond: (input: RespondApprovalInput) => Promise<void>;
  /** The composer that takes focus back once the last card here is answered. */
  readonly returnFocusId: string;
}

/**
 * Where a permission card sits decides how its spacing rides inside the reveal: a negative margin
 * cancels the gap its container adds at once, and padding inside the clip opens it over time.
 */
const REVEAL_GAP = {
  turn: { outer: "", inner: "py-4" },
  list: { outer: "-mt-8", inner: "pt-8" },
} as const;

type RevealGap = keyof typeof REVEAL_GAP;

/** The frame a teammate asks through, the same for the Lead and for each worker. */
export const ASK_CARD =
  "rounded-composer border border-edge bg-panel p-1 transition-[border-color] duration-150 ease-out focus-within:border-edge-strong";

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
  readonly inner?: string;
  readonly children: ReactNode;
}

/** A leaving card is all but transparent by now, so its frame closes over nothing visible. */
const FADE_BEFORE_CLOSE_S = 0.1;

const atRest = (box: HTMLElement, face: HTMLElement) =>
  box.style.height === "" && (face.style.opacity === "" || face.style.opacity === "1");

/**
 * Opens the frame to the height its content lays out at, then fades the content in, so no frame
 * ever paints the card cut off by its own clip.
 */
const openFrame = (box: HTMLElement, face: HTMLElement, stepped: () => void) => {
  const fromPx = box.getBoundingClientRect().height;
  box.style.height = "";
  const toPx = box.getBoundingClientRect().height;
  box.style.height = `${fromPx}px`;
  box.style.overflowY = "clip";
  let fading: AnimationPlaybackControls | null = null;
  const fadeIn = () => {
    box.style.removeProperty("height");
    box.style.removeProperty("overflow-y");
    stepped();
    fading = animate(
      face,
      { opacity: 1 },
      {
        ...crossfade,
        onComplete: () => face.style.removeProperty("opacity"),
      },
    );
  };
  const opening = animate(fromPx, toPx, {
    ...cardTravel(toPx - fromPx),
    onUpdate: (px) => {
      box.style.height = `${px}px`;
      stepped();
    },
    onComplete: fadeIn,
  });

  return () => {
    opening.stop();
    fading?.stop();
  };
};

/**
 * Fades the content out where it sits, then closes the empty frame, with the gap inside it, on a
 * tween that ends on time. It closes from the height it last painted at and never lays out
 * collapsed first: Chromium's scroll anchoring would shift the transcript in that pass.
 */
const closeFrame = (box: HTMLElement, face: HTMLElement, fromPx: number) => {
  box.style.overflowY = "clip";
  const fading = animate(face, { opacity: 0 }, crossfade);
  const closing = closeHeight(box, fromPx, { ...cardTravel(fromPx), delay: FADE_BEFORE_CLOSE_S });

  return {
    closed: closing.closed,
    stop: () => {
      fading.stop();
      closing.stop();
    },
  };
};

/**
 * A card that arrives opens its frame, then fades in, and one that leaves fades, then closes. A
 * card asked again while it closed opens back from the height it had reached.
 *
 * The close starts once per leave: `usePresence` hands out a new `safeToRemove` on every render,
 * and restarting the close would throw it back to the height it started from.
 */
function PacedCardReveal({ outer, inner, children }: CardRevealProps) {
  const [present, safeToRemove] = usePresence();
  const frame = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const arriving = useRef(use(PresenceContext)?.initial !== false);
  const holdEnd = use(HoldEndContext);
  const reportStep = useReportHeightStep();
  const stepped = useEffectEvent(reportStep);
  const removed = useEffectEvent(() => safeToRemove?.());

  useLayoutEffect(() => {
    const box = frame.current;
    const face = surface.current;
    if (box === null || face === null) return;
    if (present) {
      if (arriving.current) {
        arriving.current = false;
        box.style.height = "0px";
        face.style.opacity = "0";
      }
      if (atRest(box, face)) return;
      return openFrame(box, face, stepped);
    }

    const fromPx = box.getBoundingClientRect().height;
    if (fromPx < 0.5) {
      // AnimatePresence starts waiting on this exit in its own layout effect, after this one.
      queueMicrotask(removed);
      return;
    }
    const release = holdEnd();
    const closing = closeFrame(box, face, fromPx);
    void closing.closed.then(removed);

    return () => {
      closing.stop();
      release();
    };
  }, [present, holdEnd]);

  return (
    <div ref={frame} data-leaving={present ? undefined : ""} inert={!present} className={outer}>
      <div ref={surface} data-card-surface="" className={inner}>
        {children}
      </div>
    </div>
  );
}

/** Opens a card inside an AnimatePresence and closes it with its controls inert. */
export function CardReveal(props: CardRevealProps) {
  if (useReducedMotion() !== true) return <PacedCardReveal {...props} />;

  return (
    <HeightReveal className={props.outer}>
      <div data-card-surface="" className={props.inner}>
        {props.children}
      </div>
    </HeightReveal>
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
  const lead = use(LeadIdentityContext);
  if (isQuestionApproval(approval)) {
    return (
      <AnimatePresence initial={false}>
        {approval.status === "resolved" && (
          <CardReveal key="receipt" outer="not-first:mt-1.5 [&+.response-prose]:mt-1.5">
            <ResolvedQuestionCard approval={approval} />
          </CardReveal>
        )}
      </AnimatePresence>
    );
  }

  return (
    <CardReveal outer={REVEAL_GAP[gap].outer} inner={REVEAL_GAP[gap].inner}>
      <div className={ASK_CARD}>
        <AskHeader
          face={lead?.face ?? <Icon icon={ShieldIcon} className="size-4 shrink-0 text-input" />}
        >
          {lead === null ? (
            "Approval needed"
          ) : (
            <>
              <span className="font-medium text-fg-secondary">{lead.name}</span> needs your approval
            </>
          )}
        </AskHeader>
        <div className="px-2.5 pt-2 pb-2.5">
          <PermissionBody
            approval={approval}
            label={permissionLabel(approval, lead?.name ?? null)}
            tracked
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
  return (
    <PermissionBody
      approval={props.approval}
      label={permissionLabel(props.approval, props.variant === "turn" ? null : props.asker)}
      tracked={props.variant !== "crew"}
      returnFocusId={props.returnFocusId}
      onRespond={props.onRespond}
    />
  );
}
