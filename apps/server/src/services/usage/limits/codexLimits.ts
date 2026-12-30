import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import type { UsageLimitWindow } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  isoFromEpochSeconds,
  type LimitProbe,
  makeLimitWindow,
  SESSION_MINUTES,
  unavailable,
  WEEK_MINUTES,
} from "./limitWindows.ts";

const MONTH_MINUTES = 30 * 24 * 60;
const ROLLOUT_TAIL_BYTES = 512 * 1024;
const MAX_ROLLOUTS_SCANNED = 8;

const OptionalNumber = Schema.optionalKey(Schema.NullOr(Schema.Number));
const OptionalString = Schema.optionalKey(Schema.NullOr(Schema.String));

const RateLimitWindow = Schema.NullOr(
  Schema.Struct({
    usedPercent: OptionalNumber,
    used_percent: OptionalNumber,
    windowDurationMins: OptionalNumber,
    window_minutes: OptionalNumber,
    resetsAt: OptionalNumber,
    resets_at: OptionalNumber,
  }),
);

/** The app-server speaks camelCase; rollout files on disk use snake_case. */
const RateLimitSnapshot = Schema.Struct({
  limitId: OptionalString,
  limit_id: OptionalString,
  planType: OptionalString,
  plan_type: OptionalString,
  primary: Schema.optionalKey(RateLimitWindow),
  secondary: Schema.optionalKey(RateLimitWindow),
});
const decodeSnapshot = Schema.decodeUnknownOption(RateLimitSnapshot);

const POSITIONS = ["primary", "secondary"] as const;

/** Model-specific snapshots never stand in for the main Codex allowance. */
export const parseCodexRateLimits = (raw: unknown): ReadonlyArray<UsageLimitWindow> | undefined => {
  const decoded = decodeSnapshot(raw);
  if (decoded._tag === "None") return undefined;

  const snapshot = decoded.value;
  const limitId = snapshot.limitId ?? snapshot.limit_id;
  if (limitId !== undefined && limitId !== null && limitId !== "codex") return undefined;

  const planType = snapshot.planType ?? snapshot.plan_type;
  const monthlyPlan = planType === "free" || planType === "go";
  const windows: UsageLimitWindow[] = [];
  for (const position of POSITIONS) {
    const window = snapshot[position];
    const usedPercent = window?.usedPercent ?? window?.used_percent;
    if (
      window === undefined ||
      window === null ||
      usedPercent === undefined ||
      usedPercent === null
    ) {
      continue;
    }
    const fallbackMinutes =
      position === "secondary" ? WEEK_MINUTES : monthlyPlan ? MONTH_MINUTES : SESSION_MINUTES;
    windows.push(
      makeLimitWindow({
        id: position,
        usedPercent,
        windowMinutes: window.windowDurationMins ?? window.window_minutes ?? fallbackMinutes,
        resetsAt: isoFromEpochSeconds(window.resetsAt ?? window.resets_at),
      }),
    );
  }

  return windows.length > 0 ? windows : undefined;
};

export const parseCodexRateLimitNotification = (
  method: string,
  params: Record<string, unknown>,
): ReadonlyArray<UsageLimitWindow> | undefined =>
  method === "account/rateLimits/updated" ? parseCodexRateLimits(params.rateLimits) : undefined;

const RolloutLine = Schema.fromJsonString(
  Schema.Struct({
    payload: Schema.Struct({ type: Schema.Literal("token_count"), rate_limits: Schema.Unknown }),
  }),
);
const decodeRolloutLine = Schema.decodeUnknownOption(RolloutLine);

export const latestRolloutRateLimits = (
  text: string,
): ReadonlyArray<UsageLimitWindow> | undefined => {
  const lines = text.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line === undefined || !line.includes('"rate_limits"')) continue;
    const decoded = decodeRolloutLine(line);
    if (decoded._tag === "None") continue;
    const windows = parseCodexRateLimits(decoded.value.payload.rate_limits);
    if (windows !== undefined) return windows;
  }

  return undefined;
};

const sortedEntries = async (dir: string): Promise<ReadonlyArray<string>> => {
  const entries = await NodeFS.readdir(dir).catch(() => []);
  return entries.toSorted().toReversed();
};

const recency = (file: string) => NodePath.basename(file);

/** Archived sessions sit in one flat folder, under file names that start with their date. */
const newestArchivedRollouts = async (archiveDir: string): Promise<ReadonlyArray<string>> =>
  (await sortedEntries(archiveDir))
    .filter((name) => name.endsWith(".jsonl"))
    .slice(0, MAX_ROLLOUTS_SCANNED)
    .map((name) => NodePath.join(archiveDir, name));

/** Sessions live under sessions/YYYY/MM/DD, so names sort by recency. */
const newestRollouts = async (sessionsDir: string): Promise<ReadonlyArray<string>> => {
  const found: string[] = [];
  for (const year of await sortedEntries(sessionsDir)) {
    for (const month of await sortedEntries(NodePath.join(sessionsDir, year))) {
      for (const day of await sortedEntries(NodePath.join(sessionsDir, year, month))) {
        const dayDir = NodePath.join(sessionsDir, year, month, day);
        const files = (await sortedEntries(dayDir)).filter((name) => name.endsWith(".jsonl"));
        found.push(...files.map((name) => NodePath.join(dayDir, name)));
        if (found.length >= MAX_ROLLOUTS_SCANNED) return found.slice(0, MAX_ROLLOUTS_SCANNED);
      }
    }
  }

  return found;
};

const readTail = async (file: string): Promise<string> => {
  const handle = await NodeFS.open(file, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, ROLLOUT_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } finally {
    await handle.close();
  }
};

export const probeCodexLimits: LimitProbe = async ({ homeDir }) => {
  if (homeDir === undefined) return unavailable("Codex's home folder could not be found.");

  // Scuttle archives its own Codex threads, so the latest limits are often in the archive.
  const [active, archived] = await Promise.all([
    newestRollouts(NodePath.join(homeDir, "sessions")),
    newestArchivedRollouts(NodePath.join(homeDir, "archived_sessions")),
  ]);
  const rollouts = [...active, ...archived]
    .toSorted((a, b) => (recency(a) < recency(b) ? 1 : -1))
    .slice(0, MAX_ROLLOUTS_SCANNED);

  for (const rollout of rollouts) {
    const text = await readTail(rollout).catch(() => "");
    const windows = latestRolloutRateLimits(text);
    if (windows !== undefined) return { kind: "windows", source: "local", windows };
  }

  return unavailable("Codex has not reported plan limits yet. They appear after a Codex turn.");
};
