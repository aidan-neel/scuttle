import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  Copy as CopyIcon,
  Dots as DotsIcon,
  Folder as FolderIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  HarnessSyncState,
  ScuttleSkill,
  ScuttleSkillDetail,
  SkillsInvocationReport,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { type Brand, BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { SkillsCatalogList } from "./SkillsCatalogList.tsx";
import { AskSkillLeadFooter, SkillSparkline } from "./SkillsUsageChart.tsx";

type DetailState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly detail: ScuttleSkillDetail }
  | { readonly kind: "error"; readonly message: string };

const HARNESS_BRAND: Readonly<Record<string, Brand>> = {
  claude: "claude",
  "claude-code": "claude",
  codex: "codex",
  antigravity: "antigravity",
  opencode: "opencode",
  copilot: "copilot",
  cursor: "cursor",
  devin: "devin",
  "mistral-vibe": "mistral-vibe",
  muse: "muse",
};

interface SkillsCatalogPaneProps {
  readonly skills: ReadonlyArray<ScuttleSkill>;
  readonly harnesses: ReadonlyArray<HarnessSyncState>;
  readonly localEdits: ReadonlyArray<string>;
  readonly revision: string | null;
  readonly invocations: SkillsInvocationReport | null;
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
}

export function SkillsCatalogPane({
  skills,
  harnesses,
  localEdits,
  revision,
  invocations,
  refreshToken,
  selectedSkillId,
  syncBusy,
  onSelectSkillId,
  onSyncHarnesses,
  onAskAgentToEdit,
  onLoadRawFile,
  onSaveSkillFile,
  onDeleteSkill,
}: SkillsCatalogPaneProps) {
  const { getSkillDetail } = useWorkspaceActions();
  const leadAgent = useWorkspaceSelector((s) => s.agents[0] ?? null);
  const [query, setQuery] = useState("");
  const [activeFile, setActiveFile] = useState("SKILL.md");
  const [detailState, setDetailState] = useState<DetailState>({ kind: "idle" });
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const openFolder = getDesktopBridge()?.openFolder;

  const normalized = query
    .trim()
    .toLowerCase()
    .replace(/^\/?(?:scuttle|skuttle):/, "");
  const visible = skills.filter((skill) => {
    if (normalized.length === 0) return true;
    return (
      skill.id.toLowerCase().includes(normalized) ||
      skill.command.toLowerCase().includes(normalized) ||
      skill.description.toLowerCase().includes(normalized)
    );
  });

  const activeSkill = visible.find((s) => s.id === selectedSkillId) ?? visible[0] ?? null;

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

  const selectSkill = (skill: ScuttleSkill) => {
    onSelectSkillId(skill.id);
    setActiveFile("SKILL.md");
    setEditing(false);
    setEditError(null);
  };

  const startEditing = async (skill: ScuttleSkill) => {
    setEditError(null);
    setSaving(true);
    try {
      const raw = await onLoadRawFile(skill.id, activeFile);
      setDraft(raw.content);
      setEditing(true);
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
      setEditing(false);
    } catch (cause: unknown) {
      setEditError(describeApiError(cause, "Could not save skill."));
    } finally {
      setSaving(false);
    }
  };

  const removePersonalSkill = async (skill: ScuttleSkill) => {
    setEditError(null);
    setSaving(true);
    try {
      const ok = await onDeleteSkill(skill.id);
      if (ok) setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const copyText = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const editedSet = new Set(localEdits);
  const installedHarnesses = harnesses.filter((h) => h.status !== "not-installed");
  const files = detailState.kind === "ready" ? detailState.detail.files : ["SKILL.md"];
  const activeDir = activeSkill === null ? "" : activeSkill.path.replace(/[/\\][^/\\]+$/, "");
  const activeStat =
    activeSkill !== null && invocations !== null
      ? (invocations.skills.find((entry) => entry.skillId === activeSkill.id) ?? null)
      : null;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <SkillsCatalogList
        query={query}
        onQueryChange={setQuery}
        visible={visible}
        activeSkillId={activeSkill?.id ?? null}
        harnesses={harnesses}
        editedSet={editedSet}
        onSelectSkill={selectSkill}
      />

      <aside className="flex w-[min(28.5rem,44%)] shrink-0 flex-col p-2 pl-0">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-canvas bg-panel p-5">
          {activeSkill === null ? (
            <p className="text-label text-fg-muted">Select a skill to inspect its instructions.</p>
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
                <Menu.Root>
                  <Menu.Trigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="More skill actions"
                        className="shrink-0"
                      />
                    }
                  >
                    <Icon icon={DotsIcon} />
                  </Menu.Trigger>
                  <MenuPopup align="end" label="Skill actions">
                    <Menu.Item
                      className={MENU_ITEM_CLASS}
                      onClick={() => copyText(activeSkill.command)}
                    >
                      <Icon icon={copied ? CheckIcon : CopyIcon} />
                      <span>{copied ? "Copied command" : "Copy command"}</span>
                    </Menu.Item>
                    {openFolder !== undefined && (
                      <Menu.Item
                        className={MENU_ITEM_CLASS}
                        onClick={() => void openFolder(activeDir)}
                      >
                        <Icon icon={FolderIcon} />
                        <span>Open folder</span>
                      </Menu.Item>
                    )}
                    {activeSkill.source === "personal" && (
                      <>
                        <MenuSeparator />
                        <Menu.Item
                          className={MENU_ITEM_DANGER_CLASS}
                          disabled={saving}
                          onClick={() => void removePersonalSkill(activeSkill)}
                        >
                          <Icon icon={TrashIcon} />
                          <span>
                            {activeSkill.overridesBuiltIn ? "Revert override" : "Delete skill"}
                          </span>
                        </Menu.Item>
                      </>
                    )}
                  </MenuPopup>
                </Menu.Root>
              </div>

              {installedHarnesses.length > 0 && (
                <div className="mt-4 shrink-0 space-y-2 text-label">
                  {installedHarnesses.map((harness) => {
                    const brand = HARNESS_BRAND[harness.id];
                    const needsUpdate =
                      harness.status === "behind" || harness.status === "conflict";
                    return (
                      <div key={harness.id} className="flex h-7 items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-2 text-fg">
                          {brand !== undefined ? (
                            <BrandLogo brand={brand} className="size-4" />
                          ) : harness.id === "scuttle" ? (
                            <ScuttleLogo wordmark={false} className="size-4 shrink-0 text-fg" />
                          ) : null}
                          <span className="truncate">{harness.name}</span>
                        </span>
                        {needsUpdate ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={syncBusy}
                            className="bg-raised px-2.5 hover:bg-hover"
                            onClick={() => void onSyncHarnesses()}
                          >
                            <span
                              aria-hidden
                              className="size-1.5 shrink-0 rotate-45 rounded-[1px] bg-warning"
                            />
                            Update
                          </Button>
                        ) : (
                          <span className="text-meta text-fg-muted">Up to date</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <dl className="mt-4 shrink-0 space-y-2 text-meta">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-fg-muted">Folder</dt>
                  <dd className="flex min-w-0 items-center gap-1.5 font-mono text-fg-secondary">
                    <span className="truncate" title={activeDir}>
                      {activeDir}
                    </span>
                    <button
                      type="button"
                      tabIndex={0}
                      onClick={() => copyText(activeDir)}
                      aria-label="Copy skill folder path"
                      className="cursor-pointer rounded-chip p-0.5 text-fg-muted hover:text-fg"
                    >
                      <Icon icon={copied ? CheckIcon : CopyIcon} className="size-3.5" />
                    </button>
                  </dd>
                </div>
                {revision !== null && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-fg-muted">Revision</dt>
                    <dd className="font-mono text-fg-secondary">{revision}</dd>
                  </div>
                )}
                {activeStat !== null && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-fg-muted">Last {invocations?.windowDays ?? 30} days</dt>
                    <dd className="flex items-center gap-2 text-fg-secondary">
                      <SkillSparkline uses={activeStat.dailyCounts} />
                      <span className="tabular-nums">{activeStat.count} uses</span>
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-fg-muted">Source</dt>
                  <dd className="text-fg-secondary">
                    {activeSkill.source === "personal"
                      ? activeSkill.overridesBuiltIn
                        ? "Personal override"
                        : "Personal"
                      : "Built-in"}
                    {editedSet.has(activeSkill.id) ? " · Local edit" : ""}
                  </dd>
                </div>
              </dl>

              <div className="mt-4 flex shrink-0 flex-wrap items-center gap-3">
                {files.map((file) => (
                  <button
                    key={file}
                    type="button"
                    tabIndex={0}
                    onClick={() => setActiveFile(file)}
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

              <div className="scrollbar-none mt-3 min-h-0 flex-1 overflow-y-auto">
                {editing ? (
                  <div className="flex h-full flex-col gap-2">
                    {activeSkill.source !== "personal" && (
                      <p className="text-meta text-fg-muted">
                        Saving creates a personal override in your Skills Hub.
                      </p>
                    )}
                    <textarea
                      value={draft}
                      disabled={saving}
                      onChange={(event) => setDraft(event.target.value)}
                      aria-label={`Edit ${activeSkill.id}`}
                      className="min-h-64 w-full flex-1 resize-none rounded-control bg-raised p-3 font-mono text-label leading-relaxed text-fg outline-none focus-visible:shadow-focus"
                    />
                  </div>
                ) : (
                  <>
                    {detailState.kind === "loading" && (
                      <p className="text-label text-fg-muted">Loading skill…</p>
                    )}
                    {detailState.kind === "error" && (
                      <p className="text-label text-danger">{detailState.message}</p>
                    )}
                    {detailState.kind === "ready" && (
                      <div className="response-prose text-label text-fg-secondary">
                        <MarkdownView content={detailState.detail.content} />
                      </div>
                    )}
                  </>
                )}
              </div>

              {editing ? (
                <div className="mt-4 flex shrink-0 items-center gap-2 pt-1">
                  <Button
                    variant="ghost"
                    size="md"
                    disabled={saving}
                    className="flex-1"
                    onClick={() => {
                      setEditing(false);
                      setEditError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="keycap"
                    size="md"
                    disabled={saving}
                    className="flex-1"
                    onClick={() => void saveEdit(activeSkill)}
                  >
                    {saving ? "Saving…" : "Save"}
                  </Button>
                </div>
              ) : (
                <AskSkillLeadFooter
                  key={activeSkill.id}
                  leadAgent={leadAgent}
                  disabled={saving}
                  onEdit={() => void startEditing(activeSkill)}
                  onAsk={(instruction) => onAskAgentToEdit(activeSkill, instruction)}
                />
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
