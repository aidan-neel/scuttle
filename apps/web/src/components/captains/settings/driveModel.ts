import type { DriveEntry, DriveRevision } from "@scuttle/contracts";
import { formatRelativeAge } from "@/lib/format.ts";

/** A Drive revision and, when the caller knows it, who wrote it. */
export interface DriveHistoryEntry extends DriveRevision {
  readonly author?: "captain" | "you";
}

export interface DriveRow {
  readonly path: string;
  readonly name: string;
  readonly kind: DriveEntry["kind"];
  readonly depth: number;
  readonly open: boolean;
  /** How many files a folder holds, at any depth. */
  readonly fileCount: number;
}

interface DriveNode {
  readonly path: string;
  readonly kind: DriveEntry["kind"];
  readonly children: Map<string, DriveNode>;
}

const ROOT_ORDER = ["AGENTS.md", "CREW.md", "NOTES.md", "DIGEST.md"];
const DAY_MS = 86_400_000;
const YEAR_SHOWN_AFTER_DAYS = 300;

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const buildTree = (entries: ReadonlyArray<DriveEntry>): DriveNode => {
  const root: DriveNode = { path: "", kind: "dir", children: new Map() };
  for (const entry of entries) {
    const parts = entry.path.split("/").filter(Boolean);
    let parent = root;
    parts.forEach((part, index) => {
      const kind = index < parts.length - 1 ? "dir" : entry.kind;
      const known = parent.children.get(part);
      const node = known ?? {
        path: parts.slice(0, index + 1).join("/"),
        kind,
        children: new Map(),
      };
      if (known === undefined) parent.children.set(part, node);
      parent = node;
    });
  }
  return root;
};

const rank = ({ path }: DriveNode) => {
  const index = ROOT_ORDER.indexOf(path);
  return index === -1 ? ROOT_ORDER.length : index;
};

const byPlace = (a: DriveNode, b: DriveNode) =>
  a.kind === b.kind
    ? rank(a) - rank(b) || a.path.localeCompare(b.path)
    : a.kind === "file"
      ? -1
      : 1;

const countFiles = (node: DriveNode): number =>
  node.kind === "file"
    ? 1
    : [...node.children.values()].reduce((total, child) => total + countFiles(child), 0);

/** The rows to draw. A query opens every folder on the way to a match and hides the rest. */
export const driveRows = (
  entries: ReadonlyArray<DriveEntry>,
  closed: ReadonlySet<string>,
  query: string,
): ReadonlyArray<DriveRow> => {
  const needle = query.trim().toLowerCase();
  const shown =
    needle === ""
      ? entries
      : entries.filter(
          (entry) => entry.kind === "file" && entry.path.toLowerCase().includes(needle),
        );
  const walk = (node: DriveNode, depth: number): ReadonlyArray<DriveRow> =>
    [...node.children.values()].sort(byPlace).flatMap((child) => {
      const open = needle !== "" || !closed.has(child.path);
      const row: DriveRow = {
        path: child.path,
        name: nameOf(child.path),
        kind: child.kind,
        depth,
        open,
        fileCount: countFiles(child),
      };
      return child.kind === "dir" && open ? [row, ...walk(child, depth + 1)] : [row];
    });
  return walk(buildTree(shown), 0);
};

/** A typed file name as a Drive path, or null when it can't be one or is taken. */
export const newDrivePath = (text: string, entries: ReadonlyArray<DriveEntry>): string | null => {
  const parts = text.trim().split("/");
  const safe = parts.every((part) => part !== "" && !part.startsWith(".") && !part.includes("\\"));
  if (!safe) return null;
  const path = /\.[a-z0-9]+$/i.test(nameOf(text.trim())) ? text.trim() : `${text.trim()}.md`;
  return entries.some((entry) => entry.path.toLowerCase() === path.toLowerCase()) ? null : path;
};

const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

export const formatRevisionTime = (iso: string, nowMs = Date.now()): string => {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const days = Math.round((startOfDay(nowMs) - startOfDay(ms)) / DAY_MS);
  if (days <= 0) return formatRelativeAge(iso, nowMs);
  if (days === 1) return "Yesterday";
  const date = new Date(ms);
  if (days < 7) return date.toLocaleDateString("en-GB", { weekday: "short" });
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(days < YEAR_SHOWN_AFTER_DAYS ? {} : { year: "numeric" }),
  });
};
