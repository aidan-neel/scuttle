import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import type { ScuttleSkill } from "@scuttle/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { FleetSyncPane } from "@/components/skills/FleetSyncPane.tsx";
import { SkillEditorPane } from "@/components/skills/SkillEditorPane.tsx";
import { SkillInvocationsPane } from "@/components/skills/SkillInvocationsPane.tsx";
import { SkillsCatalogPane } from "@/components/skills/SkillsCatalogPane.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useSkillsHub } from "@/lib/skillsHub.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

type RightPaneTab = "skills" | "invocations" | "fleet";

export const Route = createFileRoute("/skills")({
  component: SkillsWorkspacePage,
});

function SkillsWorkspacePage() {
  const skills = useWorkspaceSelector((s) => s.skills);
  const hub = useSkillsHub();
  const [rightTab, setRightTab] = useState<RightPaneTab>("skills");
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);

  const status = hub.view.kind === "ready" ? hub.view.status : null;
  const attentionCount =
    status !== null
      ? status.harnesses.filter((h) => h.status === "behind" || h.status === "conflict").length +
        status.localEdits.length
      : 0;

  const handleSkillsChanged = () => {
    void hub.rescan().then(() => setRefreshToken((n) => n + 1));
  };

  const handleAskAgentToEdit = (skill: ScuttleSkill) => {
    setPendingPrompt(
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
            aria-label="Skills panels"
            className="flex items-center gap-0.5 rounded-control bg-panel p-0.5"
          >
            <button
              type="button"
              tabIndex={0}
              role="tab"
              aria-selected={rightTab === "skills"}
              onClick={() => setRightTab("skills")}
              className={cn(
                "cursor-pointer rounded-chip px-2.5 py-1 text-meta transition-colors",
                rightTab === "skills"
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
              aria-selected={rightTab === "invocations"}
              onClick={() => setRightTab("invocations")}
              className={cn(
                "cursor-pointer rounded-chip px-2.5 py-1 text-meta transition-colors",
                rightTab === "invocations"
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
              aria-selected={rightTab === "fleet"}
              onClick={() => setRightTab("fleet")}
              className={cn(
                "flex cursor-pointer items-center gap-1.5 rounded-chip px-2.5 py-1 text-meta transition-colors",
                rightTab === "fleet"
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
          <Button variant="ghost" size="sm" disabled={hub.busy} onClick={handleSkillsChanged}>
            <Icon icon={RefreshIcon} />
            Rescan
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 basis-[46%] flex-col">
          <SkillEditorPane
            personalDir={status?.personalDir ?? null}
            ensureEditorSession={hub.ensureEditorSession}
            onSkillsChanged={handleSkillsChanged}
            pendingPrompt={pendingPrompt}
            onPendingPromptConsumed={() => setPendingPrompt(null)}
          />
        </div>

        <div className="flex min-h-0 min-w-0 basis-[54%] flex-col">
          {rightTab === "skills" ? (
            <SkillsCatalogPane
              skills={skills}
              localEdits={status?.localEdits ?? []}
              refreshToken={refreshToken}
              selectedSkillId={selectedSkillId}
              onSelectSkillId={setSelectedSkillId}
              onAskAgentToEdit={handleAskAgentToEdit}
            />
          ) : rightTab === "invocations" ? (
            hub.invocations !== null ? (
              <SkillInvocationsPane
                report={hub.invocations}
                onSelectSkill={(skillId) => {
                  setSelectedSkillId(skillId);
                  setRightTab("skills");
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
              onAskAgentToResolve={(detail) => setPendingPrompt(detail)}
            />
          ) : hub.view.kind === "error" ? (
            <div className="p-5 text-label text-danger">{hub.view.message}</div>
          ) : (
            <div className="p-5 text-label text-fg-muted">Loading fleet sync status…</div>
          )}
        </div>
      </div>
    </section>
  );
}
