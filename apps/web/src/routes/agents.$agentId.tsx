import {
  DangerCircle as DangerCircleIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { isAgentId } from "@scuttle/shared/ids";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { AgentHeaderMenu } from "@/components/agents/AgentActionsMenu.tsx";
import { AgentConversation } from "@/components/agents/AgentConversation.tsx";
import { AgentCostPopover } from "@/components/agents/AgentCostPopover.tsx";
import { AgentProfileDialog } from "@/components/agents/AgentProfileDialog.tsx";
import { REMOVE_AGENT_DESCRIPTION } from "@/components/agents/removeAgentCopy.ts";
import { ThreadGitPopover } from "@/components/git/ThreadGitPopover.tsx";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { WorkspaceHeaderActions } from "@/components/shell/WorkspaceHeaderContext.tsx";
import {
  SidePaneHeaderButtons,
  ThreadSidePane,
  useThreadSidePane,
} from "@/components/thread/ThreadSidePane.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  ConversationPageSkeleton,
  RoutePendingSkeleton,
} from "@/components/ui/SkeletonSamples.tsx";
import { formatAgentWorkingLabel, resolveAgentActivityStatus } from "@/lib/agentStatus.ts";
import { cn } from "@/lib/utils.ts";
import { useThreadDetail, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export const Route = createFileRoute("/agents/$agentId")({
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: RoutePendingSkeleton,
  component: AgentPage,
});

const STATUS_BADGE_CLASS =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-label font-medium";

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded" }
  | { readonly kind: "error"; readonly message: string };

function AgentPage() {
  const { agentId } = Route.useParams();
  return <AgentView key={agentId} agentId={agentId} />;
}

function AgentView({ agentId }: { readonly agentId: string }) {
  const navigate = useNavigate();
  const agent = useWorkspaceSelector((s) => s.agents.find((candidate) => candidate.id === agentId));
  const work = useWorkspaceSelector((s) => s.agentWork[agentId]);
  const primaryThreadId = agent?.primaryThreadId ?? null;
  const detail = useThreadDetail(primaryThreadId ?? "");
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const workEpoch = useWorkspaceSelector((s) => s.agentWorkEpochs[agentId]);
  const detailEpoch = useWorkspaceSelector((s) =>
    primaryThreadId ? s.threadDetailEpochs[primaryThreadId] : undefined,
  );
  const isFresh =
    agent !== undefined &&
    work !== undefined &&
    detail !== undefined &&
    workEpoch === syncEpoch &&
    detailEpoch === syncEpoch;
  const { loadAgentDetail, updateAgent, deleteAgent, setActiveThread, sendAgentTurn } =
    useWorkspaceActions();
  const [load, setLoad] = useState<LoadState>(() =>
    isAgentId(agentId) && isFresh ? { kind: "loaded" } : { kind: "loading" },
  );
  const [profileOpen, setProfileOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const sidePane = useThreadSidePane(primaryThreadId ?? "");

  useEffect(() => {
    if (!isAgentId(agentId)) {
      setLoad({ kind: "error", message: "This agent link is not valid." });
      return;
    }
    let active = true;
    if (agent === undefined || work === undefined || detail === undefined) {
      setLoad({ kind: "loading" });
    }
    void loadAgentDetail(agentId).then(
      () => {
        if (active) setLoad((prev) => (prev.kind === "loaded" ? prev : { kind: "loaded" }));
      },
      (error: unknown) => {
        if (active) {
          setLoad({ kind: "error", message: describeApiError(error, "Failed to load agent.") });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [agentId, syncEpoch, loadAgentDetail]);

  useEffect(() => {
    setActiveThread(primaryThreadId);
    return () => {
      setActiveThread(null);
    };
  }, [primaryThreadId, setActiveThread]);

  const needsAttention = agent?.needsAttention === true;

  useEffect(() => {
    if (needsAttention && isAgentId(agentId)) {
      void updateAgent(agentId, { needsAttention: false });
    }
  }, [agentId, needsAttention]);

  if (load.kind === "error" || (load.kind === "loaded" && agent === undefined)) {
    return (
      <UnavailablePage message={load.kind === "error" ? load.message : "This agent was removed."} />
    );
  }

  const isLoading = agent === undefined || work === undefined || detail === undefined;
  const git =
    detail === undefined || primaryThreadId === null
      ? null
      : {
          target: { projectId: detail.thread.projectId, threadId: primaryThreadId },
          refreshKey: `${detail.thread.status.kind === "idle" ? detail.turns.length : "busy"}:${detail.thread.branch}:${detail.thread.runtime}`,
          paused: detail.thread.status.kind === "running",
        };
  const activityStatus =
    agent !== undefined && detail !== undefined
      ? resolveAgentActivityStatus(agent, detail.thread, work?.delegations)
      : null;

  return (
    <Skeleton loading={isLoading} label="Loading agent" className="skullet-fill">
      {isLoading ? (
        <ConversationPageSkeleton
          showBreadcrumb={false}
          header={
            agent !== undefined
              ? { name: agent.name, identiconStyle: agent.identiconStyle }
              : "placeholder"
          }
          footer={
            agent !== undefined
              ? { runtime: agent.runtime, modelLabel: agent.modelSelection.model }
              : undefined
          }
        />
      ) : (
        <div className="@container relative flex min-h-0 flex-1 overflow-hidden">
          <section
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 flex-col",
              sidePane.fullscreen && "hidden",
            )}
          >
            <WorkspaceHeaderActions>
              {activityStatus?.kind === "working" && (
                <span role="status" className={cn(STATUS_BADGE_CLASS, "bg-input/10 text-input")}>
                  <DotSpinner
                    variant="working"
                    label="Working"
                    className="size-[0.8125rem] text-input"
                  />
                  {formatAgentWorkingLabel(activityStatus.activeDelegations)}
                </span>
              )}
              {activityStatus?.kind === "needs-input" && (
                <span role="status" className={cn(STATUS_BADGE_CLASS, "bg-input/10 text-input")}>
                  <Icon icon={QuestionCircleIcon} className="size-[0.8125rem]" />
                  Input needed
                </span>
              )}
              {activityStatus?.kind === "error" && (
                <span role="status" className={cn(STATUS_BADGE_CLASS, "bg-danger/10 text-danger")}>
                  <Icon icon={DangerCircleIcon} className="size-[0.8125rem]" />
                  Error
                </span>
              )}
              <AgentCostPopover
                agent={agent}
                primaryThread={detail.thread}
                delegations={work.delegations}
              />
              {git !== null && (
                <ThreadGitPopover
                  target={git.target}
                  fallbackBranch={detail.thread.branch}
                  refreshKey={git.refreshKey}
                  paused={git.paused}
                />
              )}
              <SidePaneHeaderButtons sidePane={sidePane} />
              <AgentHeaderMenu
                agent={agent}
                handlers={{
                  onOpenProfile: () => setProfileOpen(true),
                  onRequestRemove: () => setConfirmRemove(true),
                }}
              />
            </WorkspaceHeaderActions>
            <AgentConversation
              agent={agent}
              detail={detail}
              onViewAgent={() => setProfileOpen(true)}
            />
            <AgentProfileDialog
              agent={agent}
              open={profileOpen}
              onOpenChange={setProfileOpen}
              onRequestRemove={() => setConfirmRemove(true)}
            />
            <ConfirmDialog
              open={confirmRemove}
              onOpenChange={setConfirmRemove}
              title={`Remove ${agent.name}?`}
              description={REMOVE_AGENT_DESCRIPTION}
              confirmLabel="Remove agent"
              onConfirm={async () => {
                await deleteAgent(agent.id);
                void navigate({ to: "/" });
              }}
            />
          </section>
          {primaryThreadId !== null && git !== null && (
            <ThreadSidePane
              sidePane={sidePane}
              threadId={primaryThreadId}
              projectId={detail.thread.projectId}
              gitTarget={git.target}
              gitRefreshKey={git.refreshKey}
              gitPaused={git.paused}
              onSendToThread={async (prompt) => {
                await sendAgentTurn(agent.id, {
                  prompt,
                  modelSelection: detail.thread.modelSelection,
                });
              }}
            />
          )}
        </div>
      )}
    </Skeleton>
  );
}
