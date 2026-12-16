import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  Copy as CopyIcon,
  Dots as DotsIcon,
  EditOne as EditOneIcon,
  Folder as FolderIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ScuttleSkill, ScuttleSkillDetail } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { SearchField } from "@/components/settings/primitives.tsx";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";

type SkillCategory = "all" | "workflows" | "verification" | "principles" | "overrides";

const WORKFLOW_IDS = new Set([
  "go",
  "full-send",
  "full-stop",
  "council",
  "hill",
  "babysit-pr",
  "modernize",
  "swarm",
  "arena",
  "interrogate",
  "research",
  "design",
  "architect",
]);

const VERIFICATION_IDS = new Set([
  "control-ui",
  "control-cli",
  "tdd",
  "deslop",
  "codehygiene",
  "no-comments",
  "blast-radius",
  "benchmark-checklist",
  "testing-best-practices",
]);

const matchesCategory = (skill: ScuttleSkill, category: SkillCategory): boolean => {
  switch (category) {
    case "all":
      return true;
    case "workflows":
      return WORKFLOW_IDS.has(skill.id);
    case "verification":
      return VERIFICATION_IDS.has(skill.id) || skill.id.includes("verification");
    case "principles":
      return skill.id.startsWith("principle-");
    case "overrides":
      return skill.source === "personal";
  }
};

const CATEGORIES: ReadonlyArray<{ readonly id: SkillCategory; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "workflows", label: "Workflows" },
  { id: "verification", label: "Verification" },
  { id: "principles", label: "Principles" },
  { id: "overrides", label: "Personal" },
];

type DetailState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly detail: ScuttleSkillDetail }
  | { readonly kind: "error"; readonly message: string };

interface SkillsCatalogPaneProps {
  readonly skills: ReadonlyArray<ScuttleSkill>;
  readonly localEdits: ReadonlyArray<string>;
  readonly refreshToken: number;
  readonly selectedSkillId: string | null;
  readonly onSelectSkillId: (id: string) => void;
  readonly onAskAgentToEdit: (skill: ScuttleSkill) => void;
  readonly onLoadRawFile: (
    id: string,
    file?: string,
  ) => Promise<{ readonly content: string; readonly file: string }>;
  readonly onSaveSkillFile: (id: string, content: string, file?: string) => Promise<unknown>;
  readonly onDeleteSkill: (id: string) => Promise<boolean>;
}

export function SkillsCatalogPane({
  skills,
  localEdits,
  refreshToken,
  selectedSkillId,
  onSelectSkillId,
  onAskAgentToEdit,
  onLoadRawFile,
  onSaveSkillFile,
  onDeleteSkill,
}: SkillsCatalogPaneProps) {
  const { getSkillDetail } = useWorkspaceActions();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SkillCategory>("all");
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
    if (!matchesCategory(skill, category)) return false;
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

  const copyCommand = (command: string) => {
    void navigator.clipboard.writeText(command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const editedSet = new Set(localEdits);
  const files = detailState.kind === "ready" ? detailState.detail.files : ["SKILL.md"];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-2 border-b border-line px-3.5 py-2.5">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={`Filter ${skills.length} skills…`}
        />
        <div className="flex flex-wrap items-center gap-1">
          {CATEGORIES.map((entry) => {
            const active = entry.id === category;
            return (
              <button
                key={entry.id}
                type="button"
                tabIndex={0}
                onClick={() => setCategory(entry.id)}
                className={cn(
                  "cursor-pointer rounded-chip px-2 py-1 text-meta transition-colors duration-(--dur-hover)",
                  active
                    ? "bg-fg/10 font-medium text-fg"
                    : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
                )}
              >
                {entry.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="scrollbar-none w-48 shrink-0 overflow-y-auto border-r border-line p-2">
          {visible.length === 0 ? (
            <p className="px-2 py-4 text-meta text-fg-muted">No matching skills.</p>
          ) : (
            <div className="space-y-0.5">
              {visible.map((skill) => {
                const selected = activeSkill?.id === skill.id;
                const isEdited = editedSet.has(skill.id);
                return (
                  <button
                    key={skill.id}
                    type="button"
                    tabIndex={0}
                    onClick={() => selectSkill(skill)}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-control px-2 py-1.5 text-left text-label transition-colors duration-(--dur-hover)",
                      selected
                        ? "bg-selected font-medium text-fg"
                        : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
                    )}
                  >
                    <span className="truncate font-mono text-[0.78rem]">{skill.id}</span>
                    {(isEdited || skill.source === "personal") && (
                      <span
                        title={isEdited ? "Modified locally" : "Personal skill"}
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          isEdited ? "bg-primary" : "bg-success",
                        )}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="scrollbar-none flex min-w-0 flex-1 flex-col overflow-y-auto px-5 py-4">
          {activeSkill === null ? (
            <p className="text-label text-fg-muted">Select a skill to inspect its instructions.</p>
          ) : (
            <>
              <div className="mb-4 flex items-center justify-between gap-3 border-b border-line pb-3">
                <div className="flex min-w-0 items-center gap-2">
                  <h2 className="truncate text-title font-semibold text-fg">{activeSkill.id}</h2>
                  {activeSkill.source === "personal" && (
                    <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                      {activeSkill.overridesBuiltIn ? "Override" : "Personal"}
                    </span>
                  )}
                  {editedSet.has(activeSkill.id) && (
                    <span className="rounded-chip bg-primary/15 px-1.5 py-0.5 text-meta text-input">
                      Local edit
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {editing ? (
                    <>
                      <Button
                        variant="ghost"
                        size="md"
                        disabled={saving}
                        onClick={() => {
                          setEditing(false);
                          setEditError(null);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        size="md"
                        disabled={saving}
                        onClick={() => void saveEdit(activeSkill)}
                      >
                        {saving ? "Saving…" : "Save"}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="secondary"
                        size="md"
                        disabled={saving}
                        onClick={() => void startEditing(activeSkill)}
                      >
                        <Icon icon={EditOneIcon} />
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="md"
                        onClick={() => onAskAgentToEdit(activeSkill)}
                      >
                        Edit with agent
                      </Button>
                      <Menu.Root>
                        <Menu.Trigger
                          render={
                            <Button variant="ghost" size="icon" aria-label="More skill actions" />
                          }
                        >
                          <Icon icon={DotsIcon} />
                        </Menu.Trigger>
                        <MenuPopup align="end" label="Skill actions">
                          <Menu.Item
                            className={MENU_ITEM_CLASS}
                            onClick={() => copyCommand(activeSkill.command)}
                          >
                            <Icon icon={copied ? CheckIcon : CopyIcon} />
                            <span>{copied ? "Copied command" : "Copy command"}</span>
                          </Menu.Item>
                          {openFolder !== undefined && (
                            <Menu.Item
                              className={MENU_ITEM_CLASS}
                              onClick={() => {
                                const dir = activeSkill.path.replace(/\/[^/]+$/, "");
                                void openFolder(dir);
                              }}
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
                                  {activeSkill.overridesBuiltIn
                                    ? "Revert override"
                                    : "Delete skill"}
                                </span>
                              </Menu.Item>
                            </>
                          )}
                        </MenuPopup>
                      </Menu.Root>
                    </>
                  )}
                </div>
              </div>

              {files.length > 1 && (
                <div className="mb-3 flex flex-wrap items-center gap-1">
                  {files.map((file) => (
                    <button
                      key={file}
                      type="button"
                      tabIndex={0}
                      onClick={() => setActiveFile(file)}
                      className={cn(
                        "cursor-pointer rounded-chip px-2 py-0.5 font-mono text-meta transition-colors",
                        file === activeFile
                          ? "bg-fg/10 text-fg"
                          : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
                      )}
                    >
                      {file}
                    </button>
                  ))}
                </div>
              )}

              {editError !== null && <p className="mb-3 text-label text-danger">{editError}</p>}

              {editing ? (
                <div className="flex min-h-0 flex-1 flex-col gap-2">
                  {activeSkill.source !== "personal" && (
                    <p className="text-meta text-fg-muted">
                      Saving creates a personal override in your Skills Hub that syncs across your
                      fleet.
                    </p>
                  )}
                  <textarea
                    value={draft}
                    disabled={saving}
                    onChange={(event) => setDraft(event.target.value)}
                    aria-label={`Edit ${activeSkill.id}`}
                    className="min-h-[24rem] w-full flex-1 resize-none rounded-card border border-line bg-panel p-4 font-mono text-label leading-relaxed text-fg outline-none focus:border-edge-strong"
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
                    <div className="response-prose text-body text-fg-secondary">
                      <MarkdownView content={detailState.detail.content} />
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
