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
import { WorkspaceHeaderActions } from "@/components/shell/WorkspaceHeaderContext.tsx";
import {
  SidePaneHeaderButtons,
  ThreadSidePane,
  useThreadSidePane,
} from "@/components/thread/ThreadSidePane.tsx";
import { Button } from "@/components/ui/Button.tsx";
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
      <section className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-body text-fg-secondary">
          {load.kind === "error" ? load.message : "This agent was removed."}
        </p>
        <Button variant="secondary" onClick={() => void navigate({ to: "/" })}>
          Back to home
        </Button>
      </section>
    );
  }

  const isLoading = agent === undefined || work === undefined || detail === undefined;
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
            <AgentProfileDialog agent={agent} open={profileOpen} onOpenChange={setProfileOpen} />
            <ConfirmDialog
              open={confirmRemove}
              onOpenChange={setConfirmRemove}
              title={`Remove ${agent.name}?`}
              description="This removes the agent, its conversation, and its memory from Scuttle. The project and files on disk are not touched."
              confirmLabel="Remove agent"
              onConfirm={async () => {
                await deleteAgent(agent.id);
                void navigate({ to: "/" });
              }}
            />
          </section>
          {primaryThreadId !== null && (
            <ThreadSidePane
              sidePane={sidePane}
              threadId={primaryThreadId}
              projectId={detail.thread.projectId}
              gitTarget={{ projectId: detail.thread.projectId, threadId: primaryThreadId }}
              gitRefreshKey={`${detail.thread.status.kind === "idle" ? detail.turns.length : "busy"}:${detail.thread.branch}:${detail.thread.runtime}`}
              gitPaused={detail.thread.status.kind === "running"}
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
