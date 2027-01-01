import type { ScuttleSkill } from "@scuttle/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { CreateSkillDialog } from "@/components/skills/CreateSkillDialog.tsx";
import { AddExternalSkillDialog } from "@/components/skills/external/AddExternalSkillDialog.tsx";
import type { InstructionDrafts } from "@/components/skills/instructions/documents.ts";
import { InstructionsPane } from "@/components/skills/instructions/InstructionsPane.tsx";
import { SkillInvocationsPane } from "@/components/skills/SkillInvocationsPane.tsx";
import { SkillsCatalogPane } from "@/components/skills/SkillsCatalogPane.tsx";
import { STACK_PANEL_ID, StackHeader, stackTabId } from "@/components/skills/StackHeader.tsx";
import { SyncPane } from "@/components/skills/sync/SyncPane.tsx";
import { harnessNeedsAttention, syncedHarnesses } from "@/components/skills/sync/syncStatus.ts";
import { useExternalSkills } from "@/lib/externalSkills.ts";
import { listedSkills, usageOfSkills } from "@/lib/skillListing.ts";
import { skillEditPrompt } from "@/lib/skillPrompts.ts";
import { useSkillsHub } from "@/lib/skillsHub.ts";
import { parseStackSearch, type StackView } from "@/lib/stackView.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export const Route = createFileRoute("/skills")({
  validateSearch: parseStackSearch,
  component: AgentStackPage,
});

type OpenDialog = "none" | "write" | "git";

function AgentStackPage() {
  const navigate = useNavigate();
  const view: StackView = Route.useSearch().view ?? "skills";
  const catalog = useWorkspaceSelector((s) => s.skills);
  const skillSettings = useWorkspaceSelector((s) => s.skillSettings);
  const skills = listedSkills(catalog, skillSettings);
  const { loadThreadDetail, sendTurn } = useWorkspaceActions();
  const hub = useSkillsHub();
  const external = useExternalSkills(catalog);
  const usage = hub.invocations === null ? null : usageOfSkills(hub.invocations, skills);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<InstructionDrafts>({});
  const [dialog, setDialog] = useState<OpenDialog>("none");
  const [refreshToken, setRefreshToken] = useState(0);

  const status = hub.view.kind === "ready" ? hub.view.status : null;
  const harnesses = syncedHarnesses(status?.harnesses ?? []);
  const reloadSkillFiles = () => setRefreshToken((token) => token + 1);

  const showView = (next: StackView) =>
    void navigate({ to: "/skills", search: next === "skills" ? {} : { view: next } });

  const showSkill = (id: string) => {
    setSelectedSkillId(id);
    showView("skills");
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

  const askAgentToEdit = (skill: ScuttleSkill, instruction: string) =>
    void openSkillThread(skillEditPrompt(skill, instruction, status?.personalDir ?? ""));

  const renderSync = () => {
    if (hub.view.kind === "error") {
      return (
        <div className="p-5">
          <FeedbackLine feedback={{ tone: "error", text: hub.view.message }} />
        </div>
      );
    }
    if (status === null) {
      return <p className="p-5 text-label text-fg-muted">Loading sync status…</p>;
    }
    return (
      <SyncPane
        status={status}
        harnesses={harnesses}
        skillCount={skills.length}
        busy={hub.busy}
        actionError={hub.actionError}
        lastSyncSummary={hub.lastSyncSummary}
        onUpdateConfig={hub.updateConfig}
        onReplaceLocalEdits={() => hub.sync(true)}
        onStandardsSyncChange={hub.updateStandardsSync}
        onAskAgent={(prompt) => void openSkillThread(prompt)}
      />
    );
  };

  const renderView = () => {
    switch (view) {
      case "skills":
        return (
          <SkillsCatalogPane
            skills={skills}
            builtInSkillsOff={skillSettings?.enabled === false}
            harnesses={harnesses}
            localEdits={status?.localEdits ?? []}
            external={external}
            usage={usage}
            refreshToken={refreshToken}
            selectedSkillId={selectedSkillId}
            syncBusy={hub.busy}
            onSelectSkillId={setSelectedSkillId}
            onSyncHarnesses={hub.syncHarnesses}
            onAskAgentToEdit={askAgentToEdit}
            onLoadRawFile={hub.getRawSkillFile}
            onSaveSkillFile={async (id, content, file) => {
              await hub.saveSkillFile(id, content, file);
              reloadSkillFiles();
            }}
            onDeleteSkill={async (id) => {
              const deleted = await hub.deleteSkill(id);
              if (deleted) reloadSkillFiles();
              return deleted;
            }}
          />
        );
      case "instructions":
        return (
          <InstructionsPane
            drafts={drafts}
            onDraftsChange={setDrafts}
            onInstructionsChanged={() => {
              if (status?.standardsSync === true) void hub.syncHarnesses();
            }}
          />
        );
      case "sync":
        return renderSync();
      case "invocations":
        return usage === null ? (
          <p className="p-5 text-label text-fg-muted">Loading invocations…</p>
        ) : (
          <SkillInvocationsPane usage={usage} onSelectSkill={showSkill} />
        );
    }
  };

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <StackHeader
        view={view}
        syncNeedsAttention={harnesses.some(harnessNeedsAttention)}
        busy={hub.busy}
        onViewChange={showView}
        onRescan={() => void hub.rescan().then(reloadSkillFiles)}
        onWriteSkill={() => setDialog("write")}
        onAddFromGit={() => setDialog("git")}
        onSync={() => void hub.sync()}
      />

      <div
        id={STACK_PANEL_ID}
        role="tabpanel"
        aria-labelledby={stackTabId(view)}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {renderView()}
      </div>

      <CreateSkillDialog
        open={dialog === "write"}
        onOpenChange={(open) => setDialog(open ? "write" : "none")}
        onCreate={async ({ id, content, openWithAgent }) => {
          const detail = await hub.saveSkillFile(id, content);
          showSkill(detail.skill.id);
          reloadSkillFiles();
          if (openWithAgent) {
            await openSkillThread(
              `I just created a new skill at ${detail.skill.path} (${detail.skill.command}). Help me refine its instructions and examples.`,
            );
          }
        }}
      />
      <AddExternalSkillDialog
        open={dialog === "git"}
        onOpenChange={(open) => setDialog(open ? "git" : "none")}
        onAdd={async (input) => {
          const added = await external.add(input);
          showSkill(added.id);
        }}
      />
    </section>
  );
}
