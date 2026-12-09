import type { GitBranchInfo, WorktreeInfo } from "@scuttle/contracts";
import { sanitizeSlug } from "@scuttle/shared/worktreeSlug";
import { formatShortcut, type ShortcutModifier } from "@/lib/shortcutLabels.ts";
import { worktreeLabel } from "@/lib/worktreeLabel.ts";

export type LocationTab = "local" | "worktree";

export type Loadable<T> =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly value: T }
  | { readonly kind: "error"; readonly message: string };

export interface NewWorktreeRequest {
  readonly name: string;
  readonly base: string;
  readonly startFromOrigin: boolean;
  readonly bringChanges: boolean;
}

export const linkedWorktrees = (
  worktrees: ReadonlyArray<WorktreeInfo>,
): ReadonlyArray<WorktreeInfo> => worktrees.filter((entry) => !entry.isMain && !entry.isBare);

const matchesQuery = (query: string, texts: ReadonlyArray<string | null>) => {
  const needle = query.trim().toLowerCase();
  return needle === "" || texts.some((text) => text?.toLowerCase().includes(needle) === true);
};

export const filterWorktrees = (
  entries: ReadonlyArray<WorktreeInfo>,
  query: string,
): ReadonlyArray<WorktreeInfo> =>
  entries.filter((entry) => matchesQuery(query, [worktreeLabel(entry.path), entry.branch]));

export const filterBranches = (
  branches: ReadonlyArray<GitBranchInfo>,
  query: string,
): ReadonlyArray<GitBranchInfo> => branches.filter((branch) => matchesQuery(query, [branch.name]));

/** Branch name to the linked worktree that has it checked out, which git refuses to do twice. */
export const branchHolders = (
  worktrees: ReadonlyArray<WorktreeInfo>,
): ReadonlyMap<string, WorktreeInfo> => {
  const holders = new Map<string, WorktreeInfo>();
  for (const entry of linkedWorktrees(worktrees)) {
    if (entry.branch !== null && !holders.has(entry.branch)) holders.set(entry.branch, entry);
  }

  return holders;
};

export const ROW_LIMIT = 100;

export interface CappedRows<T> {
  readonly rows: ReadonlyArray<T>;
  readonly hidden: number;
}

export const capRows = <T>(rows: ReadonlyArray<T>, limit: number = ROW_LIMIT): CappedRows<T> => ({
  rows: rows.length > limit ? rows.slice(0, limit) : rows,
  hidden: Math.max(0, rows.length - limit),
});

export const typedWorktreeBranch = (
  query: string,
  branches: ReadonlyArray<GitBranchInfo>,
  worktrees: ReadonlyArray<WorktreeInfo>,
): string | null => {
  const name = query.trim().replace(/\s+/g, "-");
  if (name === "") return null;

  const taken =
    branches.some((branch) => branch.name === name) ||
    worktrees.some((entry) => entry.branch === name || worktreeLabel(entry.path) === name);
  return taken ? null : name;
};

export const defaultBaseBranch = (
  branches: ReadonlyArray<GitBranchInfo>,
  fallback: string,
): string =>
  branches.find((branch) => branch.isDefault)?.name ??
  branches.find((branch) => branch.isCurrent)?.name ??
  fallback;

/** Mirrors the server's `<worktree root>/<repo slug>/<branch slug>-<id>` layout. */
export const worktreePathPreview = (input: {
  readonly root: string;
  readonly projectPath: string;
  readonly name: string;
}): string => {
  const root = input.root.replace(/[\\/]+$/, "");
  const leaf = input.name.trim() === "" ? "…" : `${sanitizeSlug(input.name)}-…`;
  return `${root}/${sanitizeSlug(worktreeLabel(input.projectPath))}/${leaf}`;
};

type Removability =
  | { readonly kind: "removable" }
  | { readonly kind: "needs-force"; readonly reason: string; readonly detail: string }
  | { readonly kind: "blocked"; readonly reason: string; readonly detail: string };

export const worktreeRemovability = (
  entry: WorktreeInfo,
  currentPath: string | null,
): Removability => {
  if (entry.isMain) {
    return {
      kind: "blocked",
      reason: "Main checkout",
      detail: "The project's main checkout can't be removed.",
    };
  }

  const users = entry.usedBy ?? [];
  if (entry.path === currentPath || users.length > 0) {
    return {
      kind: "blocked",
      reason: "In use",
      detail:
        users.length > 0
          ? `Used by ${users.map((title) => `"${title}"`).join(", ")}. Delete those threads or move them to local first.`
          : "This thread is using this worktree. Switch to local checkout first.",
    };
  }

  if (entry.isDirty === true) {
    return {
      kind: "needs-force",
      reason: "Uncommitted",
      detail: "Has uncommitted changes. Removing it discards them.",
    };
  }

  return { kind: "removable" };
};

export interface HandoffRequest {
  readonly branch?: string;
  readonly baseRef?: string;
  readonly startFromOrigin: boolean;
}

/**
 * Carrying changes starts from local HEAD; anything else starts clean from a named base.
 * `implicitBase` is the branch the server starts from when given no base ref, or null if unknown.
 */
export const handoffRequest = (
  request: NewWorktreeRequest,
  implicitBase: string | null,
): HandoffRequest => {
  const branch = request.name === "" ? {} : { branch: request.name };
  if (request.bringChanges) return { ...branch, startFromOrigin: false };
  if (request.startFromOrigin && request.base === implicitBase) {
    return { ...branch, startFromOrigin: true };
  }

  const baseRef = request.startFromOrigin ? `origin/${request.base}` : request.base;
  return { ...branch, baseRef, startFromOrigin: false };
};

export interface ChordEnvironment {
  readonly isMac: boolean;
  readonly isDesktop: boolean;
}

type ChordEvent = Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/** Browsers reserve Ctrl/⌘+N for a new window, so the web build uses Alt+N instead. */
const newWorktreeModifiers = (env: ChordEnvironment): ReadonlyArray<ShortcutModifier> =>
  env.isDesktop ? ["mod"] : ["alt"];

export const newWorktreeShortcut = (env: ChordEnvironment): string =>
  formatShortcut(env.isMac, newWorktreeModifiers(env), "N");

export const isNewWorktreeChord = (event: ChordEvent, env: ChordEnvironment): boolean => {
  if (event.code !== "KeyN" || event.shiftKey) return false;
  if (!env.isDesktop) return event.altKey && !event.ctrlKey && !event.metaKey;

  const mod = env.isMac ? event.metaKey : event.ctrlKey;
  const other = env.isMac ? event.ctrlKey : event.metaKey;
  return mod && !other && !event.altKey;
};
