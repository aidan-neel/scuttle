import { Plus as PlusIcon, Refresh as RefreshIcon } from "@mynaui/icons-react";
import type { ScuttleSkill } from "@scuttle/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { CreateSkillDialog } from "@/components/skills/CreateSkillDialog.tsx";
import { FleetSyncPane } from "@/components/skills/FleetSyncPane.tsx";
import { SkillInvocationsPane } from "@/components/skills/SkillInvocationsPane.tsx";
import { SkillsCatalogPane } from "@/components/skills/SkillsCatalogPane.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useSkillsHub } from "@/lib/skillsHub.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

type SkillsTab = "skills" | "invocations" | "fleet";

export const Route = createFileRoute("/skills")({
  component: SkillsWorkspacePage,
});

function SkillsWorkspacePage() {
  const navigate = useNavigate();
  const skills = useWorkspaceSelector((s) => s.skills);
  const { loadThreadDetail, sendTurn } = useWorkspaceActions();
  const hub = useSkillsHub();
  const [activeTab, setActiveTab] = useState<SkillsTab>("skills");
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  const status = hub.view.kind === "ready" ? hub.view.status : null;
  const attentionCount =
    status !== null
      ? status.harnesses.filter((h) => h.status === "behind" || h.status === "conflict").length +
        status.localEdits.length
      : 0;

  const handleRescan = () => {
    void hub.rescan().then(() => setRefreshToken((n) => n + 1));
  };

  const openSkillThread = async (prompt: string) => {
    const session = await hub.ensureEditorSession();
    const detail = await loadThreadDetail(session.threadId);
    await navigate({ to: "/threads/$threadId", params: { threadId: session.threadId } });
    if (detail !== undefined) {
      await sendTurn(detail.thread.id, {
        prompt,
        modelSelection: detail.thread.modelSelection,
      });
    }
  };

  const handleAskAgentToEdit = (skill: ScuttleSkill) => {
    void openSkillThread(
      `Read ${skill.path} (${skill.command}) and tell me what it currently does so we can edit it together.`,
    );
  };

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <header
        onDoubleClick={handleDesktopDragDoubleClick}
        className="desktop-drag flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line pr-[calc(1rem+var(--desktop-controls-inset))] pl-4"
      >
        <div className="flex items-center gap-2">
          <ExpandSidebarButton
            className="-mr-2"
            contentClassName="pr-2"
            buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
          />
          <h1 className="text-body font-medium text-fg">Skills</h1>
          {status !== null && (
            <code className="hidden font-mono text-meta text-fg-faint sm:inline">
              {status.revision}
            </code>
          )}
        </div>

        <div className="desktop-no-drag flex items-center gap-1.5">
          <div
            role="tablist"
            aria-label="Skills views"
            className="flex h-7 items-center gap-0.5 rounded-control bg-panel p-0.5"
          >
            <button
              type="button"
              tabIndex={0}
              role="tab"
              aria-selected={activeTab === "skills"}
              onClick={() => setActiveTab("skills")}
              className={cn(
                "inline-flex h-full cursor-pointer items-center rounded-chip px-2.5 text-meta transition-colors",
                activeTab === "skills"
                  ? "bg-selected font-medium text-fg"
                  : "text-fg-muted hover:text-fg-secondary",
              )}
            >
              Skills
            </button>
            <button
              type="button"
              tabIndex={0}
              role="tab"
              aria-selected={activeTab === "invocations"}
              onClick={() => setActiveTab("invocations")}
              className={cn(
                "inline-flex h-full cursor-pointer items-center rounded-chip px-2.5 text-meta transition-colors",
                activeTab === "invocations"
                  ? "bg-selected font-medium text-fg"
                  : "text-fg-muted hover:text-fg-secondary",
              )}
            >
              Invocations
            </button>
            <button
              type="button"
              tabIndex={0}
              role="tab"
              aria-selected={activeTab === "fleet"}
              onClick={() => setActiveTab("fleet")}
              className={cn(
                "inline-flex h-full cursor-pointer items-center gap-1.5 rounded-chip px-2.5 text-meta transition-colors",
                activeTab === "fleet"
                  ? "bg-selected font-medium text-fg"
                  : "text-fg-muted hover:text-fg-secondary",
              )}
            >
              <span>Fleet sync</span>
              {attentionCount > 0 && (
                <span className="rounded-full bg-fg/10 px-1.5 font-mono text-[0.6875rem] text-fg-secondary">
                  {attentionCount}
                </span>
              )}
            </button>
          </div>
          <Button variant="primary" size="md" onClick={() => setCreateOpen(true)}>
            <Icon icon={PlusIcon} />
            New skill
          </Button>
          <Button variant="ghost" size="md" disabled={hub.busy} onClick={handleRescan}>
            <Icon icon={RefreshIcon} />
            Rescan
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === "skills" ? (
          <SkillsCatalogPane
            skills={skills}
            localEdits={status?.localEdits ?? []}
            refreshToken={refreshToken}
            selectedSkillId={selectedSkillId}
            onSelectSkillId={setSelectedSkillId}
            onAskAgentToEdit={handleAskAgentToEdit}
            onLoadRawFile={hub.getRawSkillFile}
            onSaveSkillFile={async (id, content, file) => {
              await hub.saveSkillFile(id, content, file);
              setRefreshToken((n) => n + 1);
            }}
            onDeleteSkill={async (id) => {
              const ok = await hub.deleteSkill(id);
              if (ok) setRefreshToken((n) => n + 1);
              return ok;
            }}
          />
        ) : activeTab === "invocations" ? (
          hub.invocations !== null ? (
            <SkillInvocationsPane
              report={hub.invocations}
              onSelectSkill={(skillId) => {
                setSelectedSkillId(skillId);
                setActiveTab("skills");
              }}
            />
          ) : (
            <div className="p-5 text-label text-fg-muted">Loading invocation graph…</div>
          )
        ) : status !== null ? (
          <FleetSyncPane
            status={status}
            busy={hub.busy}
            actionError={hub.actionError}
            lastSyncSummary={hub.lastSyncSummary}
            onUpdateConfig={hub.updateConfig}
            onSync={hub.sync}
            onSyncHarnesses={hub.syncHarnesses}
            onAskAgentToResolve={(detail) => void openSkillThread(detail)}
          />
        ) : hub.view.kind === "error" ? (
          <div className="p-5 text-label text-danger">{hub.view.message}</div>
        ) : (
          <div className="p-5 text-label text-fg-muted">Loading fleet sync status…</div>
        )}
      </div>
      <CreateSkillDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreate={async ({ id, content, openWithAgent }) => {
          const detail = await hub.saveSkillFile(id, content);
          setSelectedSkillId(detail.skill.id);
          setActiveTab("skills");
          setRefreshToken((n) => n + 1);
          if (openWithAgent) {
            await openSkillThread(
              `I just created a new skill at ${detail.skill.path} (${detail.skill.command}). Help me refine its instructions and examples.`,
            );
          }
        }}
      />
    </section>
  );
}
