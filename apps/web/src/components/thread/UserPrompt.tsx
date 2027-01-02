import type { ThreadTurn, TurnMessageVersion } from "@scuttle/contracts";
import { use, useState } from "react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { LiveMessageVersions } from "@/components/captains/integration/LiveMessageVersions.tsx";
import { formatTurnTimestamp } from "@/lib/format.ts";
import { cn } from "@/lib/utils";
import { ImageAttachmentList, isImageAttachment } from "./ImageAttachments.tsx";
import { UserPromptText } from "./UserPromptText.tsx";

const BUBBLE_CLASS =
  "rounded-[1.125rem] bg-primary px-3.5 py-2 text-[0.9375rem] leading-[1.45] text-on-primary";
const PROMPT_CLASS =
  "rounded-card bg-composer px-3.5 py-2.5 text-[0.9375rem] leading-[1.5] text-fg";

export function SteeringPrompt({ prompt }: { readonly prompt: string }) {
  const texting = use(LeadIdentityContext) !== null;
  return (
    <div data-user-message="" className="my-3 flex justify-end">
      <div
        data-user-bubble=""
        className={cn(
          "max-w-[78%] break-words whitespace-pre-wrap",
          texting ? BUBBLE_CLASS : PROMPT_CLASS,
        )}
      >
        {prompt}
      </div>
    </div>
  );
}

const REVEAL_ON_HOVER =
  "opacity-0 transition-opacity duration-(--dur-hover) group-hover/prompt:opacity-100";

const inlineImages = (turn: ThreadTurn) => {
  const lensAttachments = new Set(
    (turn.promptChips ?? []).flatMap(({ chip }) => (chip.kind === "lens" ? [chip.attachment] : [])),
  );

  return (turn.attachments ?? [])
    .filter((_, index) => !lensAttachments.has(index))
    .filter(isImageAttachment);
};

/** What the user sent: a texting bubble to a bot, a quiet prompt card in a thread. */
export function UserPrompt({
  turn,
  focused,
}: {
  readonly turn: ThreadTurn;
  /** Focus has been in this turn, which looks up its versions like pointing at it does. */
  readonly focused: boolean;
}) {
  const texting = use(LeadIdentityContext) !== null;
  const images = inlineImages(turn);
  const hasText = turn.userMessage.length > 0 || (turn.promptChips?.length ?? 0) > 0;
  const [pointed, setPointed] = useState(false);
  const [shown, setShown] = useState<TurnMessageVersion | null>(null);
  const sentAt = !texting && (
    <time
      dateTime={turn.startedAt}
      className={cn(
        REVEAL_ON_HOVER,
        "text-meta whitespace-nowrap text-fg-faint tabular-nums select-none max-sm:hidden",
      )}
    >
      {formatTurnTimestamp(turn.startedAt)}
    </time>
  );

  return (
    <div
      data-user-message=""
      onPointerEnter={() => setPointed(true)}
      className={cn("relative flex flex-col items-end gap-1.5", texting ? "mb-4.5" : "mb-3")}
    >
      {images.length > 0 && (
        <div className="group/prompt relative max-w-[78%]">
          {!hasText && sentAt && (
            <div className="absolute top-0 right-full mt-1 mr-1.5 flex">{sentAt}</div>
          )}
          <ImageAttachmentList attachments={images} className="justify-end" />
        </div>
      )}
      {hasText && (
        <div className="group/prompt relative flex max-w-[78%] justify-end pl-1">
          <div
            className={cn(
              "absolute top-0 right-full mt-1 flex items-center gap-1",
              !texting && "mr-1.5",
            )}
          >
            {sentAt}
            <LiveMessageVersions
              turn={turn}
              enabled={pointed || focused}
              shown={shown}
              onShow={setShown}
            />
          </div>
          <div
            data-user-bubble=""
            className={cn(
              "min-w-0 break-words whitespace-pre-wrap",
              texting ? BUBBLE_CLASS : PROMPT_CLASS,
            )}
          >
            {shown === null ? <UserPromptText turn={turn} /> : shown.content}
          </div>
        </div>
      )}
    </div>
  );
}
