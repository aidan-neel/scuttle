import { describeApiError } from "@scuttle/client-runtime";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { isAgentId } from "@scuttle/shared/ids";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { AgentHeaderMenu } from "@/components/agents/AgentActionsMenu.tsx";
import { AgentConversation } from "@/components/agents/AgentConversation.tsx";
import { AgentProfileDialog } from "@/components/agents/AgentProfileDialog.tsx";
import { AgentWorkersModal } from "@/components/agents/AgentWorkersModal.tsx";
import { REMOVE_AGENT_DESCRIPTION } from "@/components/agents/removeAgentCopy.ts";
import { COMPOSER_ID } from "@/components/shell/AppShell.tsx";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { ThreadPanels } from "@/components/thread/ThreadPanels.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import {
  ConversationPageSkeleton,
  RoutePendingSkeleton,
} from "@/components/ui/SkeletonSamples.tsx";
import { focusEditorElement, focusIsLost } from "@/lib/editorReturnFocus.ts";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useThreadDetail, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export const Route = createFileRoute("/bots/$agentId")({
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: RoutePendingSkeleton,
  component: AgentPage,
});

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
  const { loadAgentDetail, updateAgent, deleteAgent, setActiveThread, sendAgentTurn } =
    useWorkspaceActions();
  const [load, setLoad] = useState<LoadState>(() =>
    isAgentId(agentId) && isFresh ? { kind: "loaded" } : { kind: "loading" },
  );
  const [profileOpen, setProfileOpen] = useState(false);
  const [workersOpen, setWorkersOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const profileFocus = useOpenerReturnFocus();

  const openProfile = (opener: HTMLElement | null) => {
    profileFocus.rememberOpener(opener);
    setProfileOpen(true);
  };

  useEffect(() => {
    if (!isAgentId(agentId)) {
      setLoad({ kind: "error", message: "This bot link is not valid." });
      return;
    }
    let active = true;
    if (agent === undefined || work === undefined || detail === undefined) {
      setLoad({ kind: "loading" });
    }
    void loadAgentDetail(agentId, { force: true }).then(
      () => {
        if (active) setLoad((prev) => (prev.kind === "loaded" ? prev : { kind: "loaded" }));
      },
      (error: unknown) => {
        if (active) {
          setLoad({ kind: "error", message: describeApiError(error, "Failed to load bot.") });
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
      <UnavailablePage message={load.kind === "error" ? load.message : "This bot was removed."} />
    );
  }

  const thread = detail?.thread ?? primaryThreadSummary;
  // Only the placeholder goes in a <Skeleton>: see ThreadPage for why.
  const content =
    agent !== undefined && work !== undefined && detail !== undefined ? (
      <AgentConversation agent={agent} detail={detail} onViewAgent={openProfile} />
    ) : (
      <Skeleton loading label="Loading bot" className="skullet-fill">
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

  return (
    <>
      <ThreadPanels
        thread={thread}
        turns={detail?.turns}
        headerMenu={
          <AgentHeaderMenu
            agent={agent}
            primaryThread={thread}
            delegations={work?.delegations ?? []}
            handlers={{
              onOpenProfile: openProfile,
              onRequestRemove: () => setConfirmRemove(true),
              onOpenWorkers: () => setWorkersOpen(true),
            }}
          />
        }
        onSendToThread={async (prompt) => {
          await sendAgentTurn(agent.id, {
            prompt,
            modelSelection: thread.modelSelection,
          });
        }}
      >
        {content}
      </ThreadPanels>
      <AgentProfileDialog
        agent={agent}
        open={profileOpen}
        onOpenChange={setProfileOpen}
        onRequestRemove={() => setConfirmRemove(true)}
        returnFocus={profileFocus.returnFocus}
      />
      <AgentWorkersModal agent={agent} open={workersOpen} onOpenChange={setWorkersOpen} />
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove ${agent.name}?`}
        description={REMOVE_AGENT_DESCRIPTION}
        confirmLabel="Remove bot"
        onConfirm={async () => {
          await deleteAgent(agent.id);
          await navigate({ to: "/" });
          const composer = document.getElementById(COMPOSER_ID);
          if (composer !== null && focusIsLost()) focusEditorElement(composer);
        }}
      />
    </>
  );
}
