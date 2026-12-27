import type { ReviewSettings, UpdateReviewSettingsInput } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

/** The settings as they will read once the server applies `patch`. */
export const mergeReviewSettings = (
  settings: ReviewSettings,
  patch: UpdateReviewSettingsInput,
): ReviewSettings => ({
  ...settings,
  ...patch,
  triggers: { ...settings.triggers, ...patch.triggers },
  posting: { ...settings.posting, ...patch.posting },
});

export const setProjectReviewed = (
  excluded: ReadonlyArray<ProjectId>,
  projectId: ProjectId,
  reviewed: boolean,
): ReadonlyArray<ProjectId> => {
  const others = excluded.filter((id) => id !== projectId);
  return reviewed ? others : [...others, projectId];
};

const GLOB_SEPARATOR = /[\n,]+/;

export const addIgnoredPaths = (
  current: ReadonlyArray<string>,
  raw: string,
): ReadonlyArray<string> => {
  const added = raw
    .split(GLOB_SEPARATOR)
    .map((glob) => glob.trim())
    .filter((glob) => glob.length > 0);
  return [...new Set([...current, ...added])];
};

export const removeIgnoredPath = (
  current: ReadonlyArray<string>,
  glob: string,
): ReadonlyArray<string> => current.filter((entry) => entry !== glob);

export const normalizeMentionHandle = (raw: string): string | null => {
  const name = raw.trim().replace(/^@+/, "").replaceAll(/\s+/g, "");
  return name.length === 0 ? null : `@${name}`;
};

export const POLL_INTERVALS: ReadonlyArray<number> = [1, 2, 5, 10, 15, 30, 60];

const intervalLabel = (minutes: number): string => {
  if (minutes === 60) return "Every hour";
  return minutes === 1 ? "Every minute" : `Every ${minutes} minutes`;
};

/** The usual intervals, plus the saved one when it is something else. */
export const pollIntervalOptions = (
  current: number,
): ReadonlyArray<{ readonly value: string; readonly label: string }> =>
  [...new Set([...POLL_INTERVALS, current])]
    .toSorted((a, b) => a - b)
    .map((minutes) => ({ value: String(minutes), label: intervalLabel(minutes) }));

export const checkResultLabel = (queued: number, projects: number): string => {
  if (queued > 0) return queued === 1 ? "Started 1 review" : `Started ${queued} reviews`;
  return projects === 0 ? "No projects" : "Nothing new";
};
