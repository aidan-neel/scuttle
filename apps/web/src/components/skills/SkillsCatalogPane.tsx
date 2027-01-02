import { describeApiError } from "@scuttle/client-runtime";
import type { ExternalSkill, HarnessSyncState, ScuttleSkill } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { type ExternalSkillActions, needsAttention } from "@/lib/externalSkills.ts";
import type { SkillUsage } from "@/lib/skillListing.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { ExternalSkillDetails } from "./external/ExternalSkillDetails.tsx";
import { RemoveExternalSkillDialog } from "./external/RemoveExternalSkillDialog.tsx";
import { SkillActionsMenu } from "./SkillActionsMenu.tsx";
import { SkillEditFooter } from "./SkillEditFooter.tsx";
import { SkillFacts } from "./SkillFacts.tsx";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState.tsx";
import { type SkillDetailState, SkillFileView } from "./SkillFileView.tsx";
import { SkillsCatalogList } from "./SkillsCatalogList.tsx";

interface OpenSkillFile {
  readonly skillId: string;
  readonly file: string;
}

const sourceLabel = (skill: ScuttleSkill, external: ExternalSkill | null): string | null => {
  switch (skill.source) {
    case "external":
      return null;
    case "personal":
      if (external !== null) return "Your copy of the Git version";
      return skill.overridesBuiltIn === true ? "Personal override" : "Personal";
    case "vendored":
      return "Built-in";
    case "repo":
      return "Project";
  }
};

const removeCopyLabel = (skill: ScuttleSkill, external: ExternalSkill | null): string => {
  if (external !== null) return "Go back to the Git version";
  return skill.overridesBuiltIn === true ? "Revert override" : "Delete skill";
};

interface SkillsCatalogPaneProps {
  readonly skills: ReadonlyArray<ScuttleSkill>;
  readonly harnesses: ReadonlyArray<HarnessSyncState>;
  readonly localEdits: ReadonlyArray<string>;
  readonly external: ExternalSkillActions;
  readonly usage: SkillUsage | null;
  readonly refreshToken: number;
  readonly selectedSkillId: string | null;
  readonly syncBusy: boolean;
  readonly onSelectSkillId: (id: string) => void;
  readonly onSyncHarnesses: () => Promise<boolean>;
  readonly onAskAgentToEdit: (skill: ScuttleSkill, instruction: string) => void;
  readonly onLoadRawFile: (
    id: string,
    file?: string,
  ) => Promise<{ readonly content: string; readonly file: string }>;
  readonly onSaveSkillFile: (id: string, content: string, file?: string) => Promise<unknown>;
  readonly onDeleteSkill: (id: string) => Promise<boolean>;
  readonly onWriteSkill: () => void;
}

export function SkillsCatalogPane({
  skills,
  harnesses,
  localEdits,
  external,
  usage,
  refreshToken,
  selectedSkillId,
  syncBusy,
  onSelectSkillId,
  onSyncHarnesses,
  onAskAgentToEdit,
  onLoadRawFile,
  onSaveSkillFile,
  onDeleteSkill,
  onWriteSkill,
}: SkillsCatalogPaneProps) {
  const { getSkillDetail } = useWorkspaceActions();
  const loading = useWorkspaceSelector((s) => s.loading);
  const leadAgent = useWorkspaceSelector((s) => s.agents[0] ?? null);
  const [query, setQuery] = useState("");
  const [openFile, setOpenFile] = useState<OpenSkillFile | null>(null);
  const [detailState, setDetailState] = useState<SkillDetailState>({ kind: "idle" });
  const [copied, setCopied] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [removingExternal, setRemovingExternal] = useState(false);
  const openFolder = getDesktopBridge()?.openFolder;

  const normalized = query
    .trim()
    .toLowerCase()
    .replace(/^\/?(?:scuttle|skuttle):/, "");
  const matchesQuery = (...fields: ReadonlyArray<string>) =>
    normalized.length === 0 || fields.some((field) => field.toLowerCase().includes(normalized));
  const visible = skills.filter((skill) =>
    matchesQuery(skill.id, skill.command, skill.description),
  );
  const catalogIds = new Set(skills.map((skill) => skill.id));
  const unloadable = external.skills.filter(
    (entry) => !catalogIds.has(entry.id) && matchesQuery(entry.id, entry.repoUrl),
  );

  const activeUnloadable =
    unloadable.find((entry) => entry.id === selectedSkillId) ??
    (visible.length === 0 ? (unloadable[0] ?? null) : null);
  const activeSkill =
    activeUnloadable === null
      ? (visible.find((s) => s.id === selectedSkillId) ?? visible[0] ?? null)
      : null;
  const activeFile =
    openFile !== null && openFile.skillId === activeSkill?.id ? openFile.file : "SKILL.md";
  const activeExternal =
    activeUnloadable ?? external.skills.find((entry) => entry.id === activeSkill?.id) ?? null;
  const editing = activeSkill !== null && editingSkillId === activeSkill.id;

  useEffect(() => {
    if (activeSkill === null) {
      setDetailState({ kind: "idle" });
      return;
    }
    let live = true;
    setDetailState({ kind: "loading" });
    void getSkillDetail(activeSkill.id, activeFile === "SKILL.md" ? undefined : activeFile).then(
      (detail) => {
        if (live) setDetailState({ kind: "ready", detail });
      },
      (cause: unknown) => {
        if (live) {
          setDetailState({
            kind: "error",
            message: cause instanceof Error ? cause.message : "Could not load skill.",
          });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [activeSkill, activeFile, getSkillDetail, refreshToken]);

  const selectSkill = (id: string) => {
    onSelectSkillId(id);
    setOpenFile(null);
    setEditingSkillId(null);
    setEditError(null);
  };

  const startEditing = async (skill: ScuttleSkill) => {
    setEditError(null);
    setSaving(true);
    try {
      const raw = await onLoadRawFile(skill.id, activeFile);
      setDraft(raw.content);
      onSelectSkillId(skill.id);
      setEditingSkillId(skill.id);
    } catch (cause: unknown) {
      setEditError(describeApiError(cause, "Could not load skill for editing."));
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async (skill: ScuttleSkill) => {
    setEditError(null);
    setSaving(true);
    try {
      await onSaveSkillFile(skill.id, draft, activeFile);
      setEditingSkillId(null);
    } catch (cause: unknown) {
      setEditError(describeApiError(cause, "Could not save skill."));
    } finally {
      setSaving(false);
    }
  };

  const cancelEditing = () => {
    setEditingSkillId(null);
    setEditError(null);
  };

  const removePersonalSkill = async (skill: ScuttleSkill) => {
    setEditError(null);
    setSaving(true);
    try {
      const ok = await onDeleteSkill(skill.id);
      if (ok) setEditingSkillId(null);
    } finally {
      setSaving(false);
    }
  };

  const removalFor = (skill: ScuttleSkill) => {
    if (skill.importedFromAgent) return null;
    if (skill.source === "personal") {
      return {
        label: removeCopyLabel(skill, activeExternal),
        disabled: saving,
        onSelect: () => void removePersonalSkill(skill),
      };
    }
    if (activeExternal === null) return null;
    return {
      label: "Remove skill",
      disabled: external.busyId === activeExternal.id,
      onSelect: () => setRemovingExternal(true),
    };
  };

  const copyText = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const editedSet = new Set(localEdits);
  const updateSet = new Set(external.skills.filter(needsAttention).map((entry) => entry.id));
  const files = detailState.kind === "ready" ? detailState.detail.files : ["SKILL.md"];
  const activeDir = activeSkill === null ? "" : activeSkill.path.replace(/[/\\][^/\\]+$/, "");
  const activeStat =
    activeSkill !== null && usage !== null
      ? (usage.skills.find((entry) => entry.skillId === activeSkill.id) ?? null)
      : null;

  const gitDetails = activeExternal !== null && (
    <ExternalSkillDetails
      skill={activeExternal}
      busy={external.busyId === activeExternal.id}
      error={external.failure?.id === activeExternal.id ? external.failure.message : null}
      onUpdate={(input) => void external.update(activeExternal.id, input)}
      onCheck={() => void external.check(activeExternal.id)}
      onMovePin={() => void external.movePin(activeExternal.id)}
    />
  );

  if (!loading && skills.length === 0 && unloadable.length === 0 && external.loadError === null) {
    return (
      <EmptyState mascot="skills" title="No skills yet">
        <EmptyStateAction onClick={onWriteSkill}>New skill</EmptyStateAction>
      </EmptyState>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden max-md:flex-col">
      <SkillsCatalogList
        query={query}
        onQueryChange={setQuery}
        visible={visible}
        unloadable={unloadable}
        loadError={external.loadError}
        emptyMessage={skills.length > 0 ? "No matching skills." : "No skills yet."}
        activeSkillId={activeUnloadable?.id ?? activeSkill?.id ?? null}
        editedSet={editedSet}
        updateSet={updateSet}
        onSelectSkill={selectSkill}
      />

      <aside className="flex min-h-0 flex-col p-2 max-md:flex-[3] md:w-[min(28.5rem,44%)] md:shrink-0 md:pl-0">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-canvas bg-panel shadow-raised p-5">
          {activeUnloadable !== null ? (
            <>
              <h2 className="truncate font-mono text-title font-medium text-fg">
                /{activeUnloadable.id}
              </h2>
              <div className="mt-3">{gitDetails}</div>
              <Button
                variant="destructive"
                className="mt-4 self-start"
                disabled={external.busyId === activeUnloadable.id}
                onClick={() => setRemovingExternal(true)}
              >
                Remove skill
              </Button>
            </>
          ) : activeSkill === null ? (
            skills.length > 0 && (
              <p className="text-label text-fg-muted">
                Select a skill to inspect its instructions.
              </p>
            )
          ) : (
            <>
              <div className="flex shrink-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate font-mono text-title font-medium text-fg">
                    /{activeSkill.id}
                  </h2>
                  {activeSkill.description.length > 0 && (
                    <p className="mt-1 text-label text-fg-muted">{activeSkill.description}</p>
                  )}
                </div>
                <SkillActionsMenu
                  copied={copied}
                  onCopyCommand={() => copyText(activeSkill.command)}
                  onOpenFolder={openFolder === undefined ? null : () => void openFolder(activeDir)}
                  removal={removalFor(activeSkill)}
                />
              </div>

              <div className="scrollbar-none mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto">
                {gitDetails}
                <SkillFacts
                  harnesses={harnesses}
                  syncBusy={syncBusy}
                  directory={activeDir}
                  copied={copied}
                  stat={activeStat}
                  windowDays={usage?.windowDays ?? 30}
                  sourceLabel={sourceLabel(activeSkill, activeExternal)}
                  onSyncHarnesses={() => void onSyncHarnesses()}
                  onCopyDirectory={() => copyText(activeDir)}
                />

                <div className="mt-4 flex shrink-0 flex-wrap items-center gap-3">
                  {files.map((file) => (
                    <button
                      key={file}
                      type="button"
                      tabIndex={0}
                      onClick={() => setOpenFile({ skillId: activeSkill.id, file })}
                      className={cn(
                        "cursor-pointer font-mono text-meta transition-colors",
                        file === activeFile
                          ? "font-medium text-fg"
                          : "text-fg-muted hover:text-fg-secondary",
                      )}
                    >
                      {file}
                    </button>
                  ))}
                </div>

                {editError !== null && (
                  <p className="mt-2 shrink-0 text-label text-danger">{editError}</p>
                )}

                <SkillFileView
                  skill={activeSkill}
                  detailState={detailState}
                  editing={editing}
                  draft={draft}
                  saving={saving}
                  onDraftChange={setDraft}
                />
              </div>

              <SkillEditFooter
                key={activeSkill.id}
                leadAgent={leadAgent}
                editing={editing}
                saving={saving}
                onEdit={() => void startEditing(activeSkill)}
                onAsk={(instruction) => onAskAgentToEdit(activeSkill, instruction)}
                onCancel={cancelEditing}
                onSave={() => void saveEdit(activeSkill)}
              />
            </>
          )}
        </div>
      </aside>
      {activeExternal !== null && (
        <RemoveExternalSkillDialog
          key={activeExternal.id}
          skill={activeExternal}
          open={removingExternal}
          onOpenChange={setRemovingExternal}
          onRemove={(options) => external.remove(activeExternal.id, options)}
        />
      )}
    </div>
  );
}
