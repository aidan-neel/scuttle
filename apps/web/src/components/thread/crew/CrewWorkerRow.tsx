import { Terminal as TerminalIcon } from "@mynaui/icons-react";
import type { LiveOutput, RespondApprovalInput, ThreadLive } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { type BotMood, liveMoodFor } from "@/lib/botMood.ts";
import { useLiveNow } from "@/lib/liveClock.ts";
import {
  elapsedSince,
  formatLiveElapsed,
  type Presence,
  resolveWorkerPresence,
} from "@/lib/livePresence.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { PermissionCard } from "../ApprovalCard.tsx";
import { isQuestionApproval } from "../questionModel.ts";
import { QuestionWizard } from "../QuestionWizard.tsx";
import { WorkerMachine } from "./WorkerMachine.tsx";
import { threadLocation, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { PresenceLine } from "./PresenceLine.tsx";
import type { CrewMember } from "./useCrew.ts";

const MOOD: Record<Presence["kind"], BotMood> = {
  thinking: "thinking",
  writing: "streaming",
  tool: "working",
  blocked: "waiting",
  workers: "idle",
  settled: "idle",
};

export const presenceMood = (presence: Presence): BotMood =>
  presence.tone === "danger" ? "error" : MOOD[presence.kind];

const memberMood = (
  presence: Presence,
  live: ThreadLive | undefined,
  finished: boolean,
): BotMood => {
  if (finished) return "happy";
  if (presence.kind === "tool" && liveMoodFor(live) === "compacting") return "compacting";

  return presenceMood(presence);
};

export const liveOutputOf = (live: ThreadLive | undefined): LiveOutput | undefined =>
  live?.activity.kind === "tool" ? live.activity.output : undefined;

function OutputAge({ at }: { readonly at: string }) {
  const now = useLiveNow(true);
  return (
    <span className="shrink-0 font-sans text-meta text-fg-muted tabular-nums">
      {formatLiveElapsed(elapsedSince(at, now))} ago
    </span>
  );
}

export function OutputPeek({
  output,
  caption,
  quiet = false,
  className,
}: {
  readonly output: LiveOutput;
  readonly caption?: string | undefined;
  readonly quiet?: boolean;
  readonly className?: string;
}) {
  return (
    <div
      role="log"
      aria-label="Latest output"
      className={cn(
        "rounded-[0.5rem] px-3 py-2 font-mono text-[0.75rem] text-fg-secondary",
        quiet
          ? "bg-fg/[0.035] leading-[1.125rem]"
          : "bg-chrome leading-5 shadow-[inset_0_0_0_1px_var(--color-edge)]",
        className,
      )}
    >
      {caption !== undefined && (
        <p className="mb-0.5 truncate font-sans text-meta text-fg-muted">{caption}</p>
      )}
      {output.tail.map((line, index) => (
        // Keyed by slot so new output updates text in place: remounted lines make WebKit clamp
        // the transcript's scroll offset, which drops a pinned view off the end.
        <p key={index} className="truncate whitespace-pre">
          {line}
        </p>
      ))}
      {!quiet && (
        <div className="flex justify-end">
          <OutputAge at={output.lastOutputAt} />
        </div>
      )}
    </div>
  );
}

interface CrewWorkerRowProps {
  readonly member: CrewMember;
  readonly returnFocusId: string;
  readonly onRespond: (approvalId: string, input: RespondApprovalInput) => Promise<void>;
}

export function CrewWorkerRow({ member, returnFocusId, onRespond }: CrewWorkerRowProps) {
  const navigate = useNavigate();
  const target = useWorkspaceTarget();
  const environmentId = target.kind === "remote" ? target.environmentId : undefined;
  const live = useThreadLive(member.childThreadId);
  const [peeking, setPeeking] = useState(false);
  const presence = resolveWorkerPresence(live, member);
  const output = liveOutputOf(live);
  const finished = presence.kind === "settled" && member.status === "completed";
  const approval = member.approval?.approval;
  const caption = [member.brief, member.branch].filter(Boolean).join(" · ");

  return (
    <li data-crew-member={member.childThreadId} className="flex flex-col">
      <div className="flex h-8 min-w-0 items-center gap-2.5 rounded-chip pr-1 pl-2 hover:bg-(--wash)">
        <BotIdenticon
          avatar={member.avatar}
          size="sm"
          mood={memberMood(presence, live, finished)}
        />
        <button
          type="button"
          tabIndex={0}
          onClick={() =>
            void navigate(
              threadLocation(
                member.remote?.threadId ?? member.childThreadId,
                member.remote?.environment.id ?? environmentId,
              ),
            )
          }
          className="w-28 shrink-0 cursor-pointer truncate rounded-chip text-left text-label font-medium text-fg outline-none hover:underline focus-visible:shadow-focus @max-sm/dock:w-20"
        >
          {member.name}
        </button>
        <WorkerMachine remote={member.remote} />
        <PresenceLine
          presence={presence}
          threadId={member.childThreadId}
          muted
          className="flex-1"
        />
        {output !== undefined && output.tail.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={peeking}
            onClick={() => setPeeking((open) => !open)}
            className="shrink-0 text-fg-muted"
          >
            <Icon icon={TerminalIcon} />
            {peeking ? "Hide" : "Peek"}
          </Button>
        )}
        {finished && <span className="shrink-0 pr-1 text-label text-success">Done</span>}
      </div>
      {peeking && output !== undefined && (
        <OutputPeek
          output={output}
          caption={caption}
          className="mt-0.5 mr-1 mb-1.5 ml-[2.125rem]"
        />
      )}
      {approval !== undefined && (
        <div data-crew-ask={approval.id} className="mt-0.5 mr-1 mb-2 ml-[2.125rem]">
          {caption && <p className="mb-1 truncate text-meta text-fg-muted">{caption}</p>}
          {isQuestionApproval(approval) ? (
            <div className="rounded-composer shadow-[inset_0_0_0_1px_var(--color-edge)]">
              <QuestionWizard
                approval={approval}
                returnFocusId={returnFocusId}
                scoped
                onRespond={onRespond}
              />
            </div>
          ) : (
            <PermissionCard
              variant="crew"
              asker={member.name}
              approval={approval}
              returnFocusId={returnFocusId}
              onRespond={(input) => onRespond(approval.id, input)}
            />
          )}
        </div>
      )}
    </li>
  );
}
