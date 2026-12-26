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
import { listedSkills, usageOfSkills } from "@/lib/skillListing.ts";
import { useSkillsHub } from "@/lib/skillsHub.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

type SkillsTab = "skills" | "invocations" | "fleet";

export const Route = createFileRoute("/skills")({
  component: SkillsWorkspacePage,
});

function SkillsWorkspacePage() {
  const navigate = useNavigate();
  const catalog = useWorkspaceSelector((s) => s.skills);
  const skillSettings = useWorkspaceSelector((s) => s.skillSettings);
  const skills = listedSkills(catalog, skillSettings);
  const { loadThreadDetail, sendTurn } = useWorkspaceActions();
  const hub = useSkillsHub();
  const usage = hub.invocations === null ? null : usageOfSkills(hub.invocations, skills);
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

  const handleAskAgentToEdit = (skill: ScuttleSkill, instruction: string) => {
    const prompt =
      instruction.trim().length > 0
        ? `Edit ${skill.command} (${skill.path}). ${instruction.trim()}`
        : `Read ${skill.path} (${skill.command}) and tell me what it currently does so we can edit it together.`;
    void openSkillThread(prompt);
  };

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <header
        onDoubleClick={handleDesktopDragDoubleClick}
        className="desktop-drag grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 pr-[calc(1rem+var(--desktop-controls-inset))] pl-4"
      >
        <div className="flex min-w-0 items-center gap-2">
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

        <div
          role="tablist"
          aria-label="Skills views"
          className="desktop-no-drag flex h-7 items-center gap-1"
        >
          <button
            type="button"
            tabIndex={0}
            role="tab"
            aria-selected={activeTab === "skills"}
            onClick={() => setActiveTab("skills")}
            className={cn(
              "inline-flex h-7 cursor-pointer items-center rounded-control px-2.5 text-label transition-colors",
              activeTab === "skills"
                ? "bg-raised font-medium text-fg"
                : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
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
              "inline-flex h-7 cursor-pointer items-center rounded-control px-2.5 text-label transition-colors",
              activeTab === "invocations"
                ? "bg-raised font-medium text-fg"
                : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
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
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-control px-2.5 text-label transition-colors",
              activeTab === "fleet"
                ? "bg-raised font-medium text-fg"
                : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
            )}
          >
            <span>Fleet sync</span>
            {attentionCount > 0 && (
              <span
                aria-label={`${attentionCount} need attention`}
                className="size-1.5 shrink-0 rotate-45 rounded-[1px] bg-warning"
              />
            )}
          </button>
        </div>

        <div className="desktop-no-drag flex items-center justify-end gap-1.5">
          <Button variant="ghost" size="md" disabled={hub.busy} onClick={handleRescan}>
            <Icon icon={RefreshIcon} />
            Rescan
          </Button>
          <Button variant="keycap" size="md" onClick={() => setCreateOpen(true)}>
            <Icon icon={PlusIcon} />
            New skill
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === "skills" ? (
          <SkillsCatalogPane
            skills={skills}
            builtInSkillsOff={skillSettings?.enabled === false}
            harnesses={status?.harnesses ?? []}
            localEdits={status?.localEdits ?? []}
            revision={status?.revision ?? null}
            usage={usage}
            refreshToken={refreshToken}
            selectedSkillId={selectedSkillId}
            syncBusy={hub.busy}
            onSelectSkillId={setSelectedSkillId}
            onSyncHarnesses={hub.syncHarnesses}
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
          usage !== null ? (
            <SkillInvocationsPane
              usage={usage}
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
            skillCount={skills.length}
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
