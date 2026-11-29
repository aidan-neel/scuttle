import type { EffortLevel, InteractionMode, RuntimeMode } from "@scuttle/contracts";

export const EFFORT_LABELS: Record<EffortLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

export const RUNTIME_MODE_LABELS: Record<RuntimeMode, string> = {
  auto: "Auto",
  "approval-required": "Ask",
  "full-access": "Full Access",
};

export const INTERACTION_MODE_LABELS: Record<InteractionMode, string> = {
  default: "Build",
  plan: "Plan",
};

export const formatRelativeAge = (iso: string | undefined, nowMs = Date.now()): string => {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  return `${weeks}w`;
};

export const formatElapsedSeconds = (ms: number): string => {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
};

const CLOCK_FORMAT = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

export const formatClockTime = (iso: string): string => {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? CLOCK_FORMAT.format(ts) : "";
};

const TURN_TIMESTAMP_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

export const TURN_TIMESTAMP_GAP_MS = 30 * 60 * 1000;

export const formatTurnTimestamp = (iso: string): string => {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? TURN_TIMESTAMP_FORMAT.format(ts) : "";
};

export const shouldShowTurnTimestamp = (
  previousIso: string | undefined,
  currentIso: string,
): boolean => {
  const current = Date.parse(currentIso);
  if (!Number.isFinite(current)) return false;
  if (previousIso === undefined) return true;
  const previous = Date.parse(previousIso);
  return !Number.isFinite(previous) || current - previous >= TURN_TIMESTAMP_GAP_MS;
};

export const formatAgentName = (projectName: string): string => {
  const words = projectName
    .trim()
    .split(/[-_\s]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  return words.length > 0 ? words.join(" ") : "Agent";
};
