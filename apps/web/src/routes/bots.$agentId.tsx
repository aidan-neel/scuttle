import { OfflineConversation } from "@/components/environment/OfflineConversation.tsx";

import { useFleet } from "@/lib/fleet.tsx";
import { useResolvedAgent } from "@/lib/useFleetThreads.ts";
import { describeApiError } from "@scuttle/client-runtime";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { isAgentId } from "@scuttle/shared/ids";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { AgentHeaderMenu } from "@/components/agents/AgentActionsMenu.tsx";
import { AgentTabs, AutomationTab } from "@/components/agents/automations/AutomationTab.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { AgentConversation } from "@/components/agents/AgentConversation.tsx";
import { AgentPageRemoveConfirm } from "@/components/agents/AgentPageRemoveConfirm.tsx";
import { AgentProfileDialog } from "@/components/agents/AgentProfileDialog.tsx";
import { AgentWorkersModal } from "@/components/agents/AgentWorkersModal.tsx";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { ThreadPanels } from "@/components/thread/ThreadPanels.tsx";
import { parseTurnSearch } from "@/components/thread/turnSearch.ts";
import {
  ConversationPageSkeleton,
  RoutePendingSkeleton,
} from "@/components/ui/SkeletonSamples.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import {
  WorkspaceBoundary,
  useThreadDetail,
  useWorkspaceActions,
  useWorkspaceSelector,
} from "@/lib/workspace.tsx";

export const Route = createFileRoute("/bots/$agentId")({
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: RoutePendingSkeleton,
  validateSearch: parseTurnSearch,
  component: AgentPage,
});

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded" }
  | { readonly kind: "error"; readonly message: string };

function AgentPage() {
  const { agentId } = Route.useParams();

  const resolved = useResolvedAgent(agentId);
  const { loading } = useFleet();

  if (resolved.kind === "loading") return <RoutePendingSkeleton />;
  if (resolved.kind === "connecting" || (resolved.kind === "offline" && loading)) {
    return <RoutePendingSkeleton />;
  }
  if (resolved.kind === "offline") {
    return (
      <OfflineConversation
        subject={{ kind: "agent", agent: resolved.cloudAgent }}
        hostName={resolved.hostName}
      />
    );
  }

  const page = <AgentView key={agentId} agentId={agentId} />;
  if (resolved.kind === "live" && resolved.location === "remote") {
    return (
      <WorkspaceBoundary key={resolved.environment?.id} controller={resolved.controller}>
        {page}
      </WorkspaceBoundary>
    );
  }

  return page;
}

function AgentView({ agentId }: { readonly agentId: string }) {
  const agent = useWorkspaceSelector((s) => s.agents.find((candidate) => candidate.id === agentId));
  const work = useWorkspaceSelector((s) => s.agentWork[agentId]);
  const primaryThreadId = agent?.primaryThreadId ?? null;
  const primaryThreadSummary = useWorkspaceSelector((s) =>
    primaryThreadId !== null ? s.threads.find((t) => t.id === primaryThreadId) : undefined,
  );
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
  const { loadAgentDetail, updateAgent, setActiveThread, sendTurn } = useWorkspaceActions();
  const [load, setLoad] = useState<LoadState>(() =>
    isAgentId(agentId) && isFresh ? { kind: "loaded" } : { kind: "loading" },
  );
  const [automations, setAutomations] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [workersOpen, setWorkersOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const profileFocus = useOpenerReturnFocus();
  const { turnId: jumpTurnId } = Route.useSearch();
  const navigate = Route.useNavigate();

  const openProfile = (opener: HTMLElement | null) => {
    profileFocus.rememberOpener(opener);
    setProfileOpen(true);
  };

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
          setLoad({
            kind: "error",
            message: describeApiError(error, "Failed to load agent."),
          });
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

  const thread = detail?.thread ?? primaryThreadSummary;
  // Only the placeholder goes in a <Skeleton>: see ThreadPage for why.
  const content =
    agent !== undefined && work !== undefined && detail !== undefined ? (
      <AgentConversation
        agent={agent}
        detail={detail}
        onViewAgent={openProfile}
        jump={{
          turnId: jumpTurnId,
          settled: detailEpoch === syncEpoch,
          onHandled: () => void navigate({ search: {}, replace: true }),
        }}
      />
    ) : (
      <Skeleton loading label="Loading agent" className="skullet-fill">
        <ConversationPageSkeleton
          showBreadcrumb={false}
          header={
            agent !== undefined ? { name: agent.name, avatar: botAvatarFor(agent) } : "placeholder"
          }
          footer={
            agent !== undefined
              ? { runtime: agent.runtime, modelLabel: agent.modelSelection.model }
              : undefined
          }
        />
      </Skeleton>
    );
  if (agent === undefined || thread === undefined) return content;

  const requestRemove = () => {
    if (!agent.isDefault) setConfirmRemove(true);
  };
  const avatar = botAvatarFor(agent);
  const leadIdentity = {
    avatar,
    name: agent.name,
    face: <BotIdenticon avatar={avatar} size="sm" mood="waiting" />,
  };
  return (
    <LeadIdentityContext value={leadIdentity}>
      <ThreadPanels
        thread={thread}
        turns={detail?.turns}
        headerMenu={
          <>
            <AgentTabs open={automations} onChange={setAutomations} />
            <AgentHeaderMenu
              agent={agent}
              primaryThread={thread}
              delegations={work?.delegations ?? []}
              handlers={{
                onOpenProfile: openProfile,
                onRequestRemove: requestRemove,
                onOpenWorkers: () => setWorkersOpen(true),
              }}
            />
          </>
        }
        onSendToThread={async (prompt) => {
          await sendTurn(thread.id, {
            prompt,
            modelSelection: thread.modelSelection,
            mode: "queue",
          });
        }}
      >
        {automations ? (
          <AutomationTab agent={agent} conversation={() => setAutomations(false)} />
        ) : (
          content
        )}
      </ThreadPanels>
      <AgentProfileDialog
        agent={agent}
        open={profileOpen}
        onOpenChange={setProfileOpen}
        onRequestRemove={requestRemove}
        returnFocus={profileFocus.returnFocus}
      />
      <AgentWorkersModal agent={agent} open={workersOpen} onOpenChange={setWorkersOpen} />
      {!agent.isDefault && (
        <AgentPageRemoveConfirm
          agent={agent}
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
        />
      )}
    </LeadIdentityContext>
  );
}
