import { XCircle as XCircleIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { AgentDelegation, RespondApprovalInput } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { approvalActions } from "@/components/thread/approvalOptions.ts";
import { type Crew, type CrewMember, workerName } from "@/components/thread/crew/useCrew.ts";
import { isQuestionApproval } from "@/components/thread/questionModel.ts";
import { WorkerHoverCard } from "@/components/thread/WorkerHoverCard.tsx";
import { useWorkerLink } from "@/components/thread/workerLink.ts";
import { Button } from "@/components/ui/Button.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { STATUS_TONE, workerMood, workerStatus } from "./crewStatus.ts";
import { findParentAgent } from "./crewModel.ts";
import { SwapText } from "./InlineMotion.tsx";
import { WorkerFace } from "./WorkerFace.tsx";
import { workerLook } from "./workerLook.ts";

export type CrewAsks = Pick<Crew, "members" | "respond">;

type Approval = NonNullable<CrewMember["approval"]>["approval"];

/** The narrowest approval and the plain refusal; broader grants stay on the full ask card. */
function InlineApproval({
  approval,
  asker,
  onRespond,
}: {
  readonly approval: Approval;
  readonly asker: string;
  readonly onRespond: (input: RespondApprovalInput) => Promise<void>;
}) {
  const [answer, setAnswer] = useState<
    | { readonly kind: "idle" }
    | { readonly kind: "sending" }
    | { readonly kind: "failed"; readonly reason: string }
  >({ kind: "idle" });
  const actions = approvalActions(approval.options);
  const allow = actions.find((action) => action.role === "approve");
  const skip = actions.find((action) => action.role === "deny");

  const respond = (optionId: string) => {
    setAnswer({ kind: "sending" });
    onRespond({ optionId }).catch((error: unknown) => {
      setAnswer({ kind: "failed", reason: describeApiError(error, "Could not send your answer.") });
    });
  };

  return (
    <span className="flex max-w-[60%] shrink-0 items-center gap-1.5">
      {answer.kind === "failed" && (
        <span role="alert" className="truncate text-label text-danger">
          {answer.reason}
        </span>
      )}
      {skip !== undefined && (
        <Button
          size="sm"
          variant="ghost"
          tabIndex={0}
          disabled={answer.kind === "sending"}
          aria-label={`Skip ${asker}'s request`}
          onClick={() => respond(skip.option.id)}
        >
          Skip
        </Button>
      )}
      {allow !== undefined && (
        <Button
          size="sm"
          variant="keycap"
          tabIndex={0}
          disabled={answer.kind === "sending"}
          aria-label={`Allow ${asker}'s request`}
          onClick={() => respond(allow.option.id)}
        >
          Allow
        </Button>
      )}
    </span>
  );
}

function CancelQueuedWorker({ delegation }: { readonly delegation: AgentDelegation }) {
  const { cancelThreadDelegation } = useWorkspaceActions();
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const cancel = async () => {
    setState("saving");
    if (!(await cancelThreadDelegation(delegation.id))) setState("failed");
  };
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      tabIndex={0}
      aria-label={
        state === "failed"
          ? "Cancel failed. Retry"
          : `Cancel queued worker ${delegation.key ?? delegation.title}`
      }
      disabled={state === "saving"}
      onClick={() => void cancel()}
    >
      <Icon icon={XCircleIcon} className={state === "failed" ? "text-danger" : "text-fg-muted"} />
    </Button>
  );
}

function CrewRowWorker({
  delegation,
  crew,
}: {
  readonly delegation: AgentDelegation;
  readonly crew: CrewAsks;
}) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const active = isDelegationActive(delegation);
  const live = useThreadLive(active ? delegation.childThreadId : undefined);
  const link = useWorkerLink({ threadId: delegation.childThreadId, remote: delegation.remote });

  const bot = agents.find((agent) => agent.primaryThreadId === delegation.childThreadId);
  const name = workerName(delegation, bot);
  const member = crew.members.find((candidate) => candidate.delegationId === delegation.id);
  const approval = member?.approval?.approval;
  const needsYou = approval !== undefined;
  const status = workerStatus(delegation, approval);
  const permission = approval !== undefined && !isQuestionApproval(approval) ? approval : undefined;

  return (
    <HeightReveal as="li">
      <div
        data-crew-worker={delegation.childThreadId}
        className="flex h-8 min-w-0 items-center gap-2 text-body"
      >
        <WorkerHoverCard
          threadId={delegation.childThreadId}
          trigger={
            <a
              href={link.href}
              tabIndex={0}
              onClick={link.open}
              className="group/worker flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-chip outline-none focus-visible:shadow-focus"
            >
              <WorkerFace
                look={workerLook(delegation, bot, findParentAgent(agents, delegation))}
                size="row"
                mood={workerMood(delegation, needsYou, live)}
              />
              <span className="sr-only">{`${name}: `}</span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate transition-colors duration-(--dur-hover) group-hover/worker:text-fg",
                  active ? "text-fg" : "text-fg-muted",
                )}
              >
                {delegation.title}
              </span>
              {permission === undefined && (
                <span data-worker-phrase={status.tone} className="grid shrink-0 justify-items-end">
                  <AnimatePresence initial={false}>
                    <SwapText key={status.text} className={STATUS_TONE[status.tone]}>
                      {status.text}
                    </SwapText>
                  </AnimatePresence>
                </span>
              )}
            </a>
          }
        />
        {delegation.status === "queued" && <CancelQueuedWorker delegation={delegation} />}
        {member !== undefined && permission !== undefined && (
          <InlineApproval
            key={permission.id}
            approval={permission}
            asker={name}
            onRespond={(input) => crew.respond(member, permission.id, input)}
          />
        )}
      </div>
    </HeightReveal>
  );
}

export function CrewRowWorkers({
  id,
  delegations,
  crew,
}: {
  readonly id: string;
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly crew: CrewAsks;
}) {
  return (
    <ul id={id} aria-label="Workers" className="flex flex-col pt-1.5">
      <AnimatePresence initial={false}>
        {delegations.map((delegation) => (
          <CrewRowWorker key={delegation.id} delegation={delegation} crew={crew} />
        ))}
      </AnimatePresence>
    </ul>
  );
}
