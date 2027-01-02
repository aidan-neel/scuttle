import { Rewind as RewindIcon } from "@mynaui/icons-react";
import type { ThreadTurn, TurnMessageVersion } from "@scuttle/contracts";
import { use, useState } from "react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import {
  LiveMessageVersions,
  MessageEditor,
} from "@/components/captains/integration/LiveMessageVersions.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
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
  onRewind,
}: {
  readonly turn: ThreadTurn;
  readonly onRewind: ((turnId: string) => void) | undefined;
}) {
  const texting = use(LeadIdentityContext) !== null;
  const images = inlineImages(turn);
  const hasText = turn.userMessage.length > 0 || (turn.promptChips?.length ?? 0) > 0;
  const [pointed, setPointed] = useState(false);
  const [shown, setShown] = useState<TurnMessageVersion | null>(null);
  const [editing, setEditing] = useState(false);

  return (
    <div
      data-user-message=""
      onPointerEnter={() => setPointed(true)}
      onFocus={() => setPointed(true)}
      className="group/message relative mb-5 flex flex-col items-end gap-1.5"
    >
      {images.length > 0 && (
        <ImageAttachmentList attachments={images} className="max-w-[78%] justify-end" />
      )}
      <div className="group/prompt relative flex max-w-[78%] items-start justify-end pl-1">
        <div
          className={cn(
            "mt-1 flex items-center gap-1",
            hasText && "absolute top-0 right-full",
            !texting && "mr-1.5",
          )}
        >
          {!texting && (
            <time
              dateTime={turn.startedAt}
              className={cn(
                REVEAL_ON_HOVER,
                "text-meta whitespace-nowrap text-fg-faint tabular-nums select-none max-sm:hidden",
              )}
            >
              {formatTurnTimestamp(turn.startedAt)}
            </time>
          )}
          {onRewind && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Rewind to before this message"
              title="Rewind to before this message"
              onClick={() => onRewind(turn.id)}
              className={cn(
                REVEAL_ON_HOVER,
                "focus-visible:opacity-100 active:scale-[0.94] [@media(hover:none)]:opacity-100",
              )}
            >
              <Icon icon={RewindIcon} />
            </Button>
          )}
        </div>
        {editing && (
          <MessageEditor
            turn={turn}
            initial={shown?.content ?? turn.userMessage}
            onSaved={(version) => {
              setShown(version);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        )}
        {hasText && !editing && (
          <div
            data-user-bubble=""
            className={cn(
              "min-w-0 break-words whitespace-pre-wrap",
              texting ? BUBBLE_CLASS : PROMPT_CLASS,
            )}
          >
            {shown === null ? <UserPromptText turn={turn} /> : shown.content}
          </div>
        )}
      </div>
      {hasText && !editing && (
        <LiveMessageVersions
          turn={turn}
          enabled={pointed}
          shown={shown}
          onShow={setShown}
          onEdit={() => setEditing(true)}
        />
      )}
    </div>
  );
}
