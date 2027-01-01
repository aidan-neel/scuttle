import type { HarnessStandardsState, HarnessSyncState } from "@scuttle/contracts";

export type SyncTone = "quiet" | "ok" | "attention";

export interface SyncLabel {
  readonly text: string;
  readonly tone: SyncTone;
}

const SKILL_LABELS: Record<HarnessSyncState["status"], SyncLabel> = {
  synced: { text: "Up to date", tone: "ok" },
  behind: { text: "Out of date", tone: "attention" },
  conflict: { text: "Conflict", tone: "attention" },
  "not-installed": { text: "Not installed", tone: "quiet" },
};

const STANDARDS_LABELS: Record<HarnessStandardsState["kind"], SyncLabel> = {
  unsupported: { text: "Not supported", tone: "quiet" },
  off: { text: "Off", tone: "quiet" },
  synced: { text: "Up to date", tone: "ok" },
  behind: { text: "Out of date", tone: "attention" },
  conflict: { text: "Conflict", tone: "attention" },
};

export const skillsLabel = (harness: HarnessSyncState): SyncLabel => SKILL_LABELS[harness.status];

export const standardsLabel = (harness: HarnessSyncState): SyncLabel =>
  harness.status === "not-installed"
    ? { text: "", tone: "quiet" }
    : STANDARDS_LABELS[harness.standards.kind];

/** The server reports Scuttle itself too, but it reads its skills directly and never syncs. */
export const syncedHarnesses = (
  harnesses: ReadonlyArray<HarnessSyncState>,
): ReadonlyArray<HarnessSyncState> => harnesses.filter((harness) => harness.id !== "scuttle");

export const harnessNeedsAttention = (harness: HarnessSyncState): boolean =>
  skillsLabel(harness).tone === "attention" || standardsLabel(harness).tone === "attention";

/** What an agent needs to know to sort out a harness, or null when nothing conflicts. */
export const conflictPrompt = (harness: HarnessSyncState): string | null => {
  const details = [
    harness.status === "conflict"
      ? `Skills in ${harness.path}: ${harness.conflictDetail ?? "a file is in the way"}`
      : null,
    harness.standards.kind === "conflict"
      ? `Instructions in ${harness.standards.path}: ${harness.standards.detail}`
      : null,
  ].filter((detail) => detail !== null);
  if (details.length === 0) return null;

  return [
    `Help me resolve what blocks Scuttle from syncing to ${harness.name}.`,
    ...details,
    "Keep my own text and any astack block exactly as they are, and ask before deleting anything.",
  ].join("\n");
};
