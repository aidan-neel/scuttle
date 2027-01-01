import type { CaptainSwarm } from "@scuttle/contracts";

export type SwarmLimits = Pick<
  CaptainSwarm,
  "maxBudgetUsd" | "maxTurnsPerWorker" | "plannedWorkers"
>;
export type SwarmLimitKey = keyof SwarmLimits;
export type SwarmLimitDraft = Readonly<Record<SwarmLimitKey, string>>;

export const LIMIT_CELLS: ReadonlyArray<{ readonly key: SwarmLimitKey; readonly label: string }> = [
  { key: "maxBudgetUsd", label: "Budget" },
  { key: "maxTurnsPerWorker", label: "Turns" },
  { key: "plannedWorkers", label: "Workers" },
];

const MONEY = /^\d+(?:\.\d{1,2})?$/;
const COUNT = /^[1-9]\d{0,5}$/;

export const formatUsd = (usd: number) =>
  `$${usd.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(usd) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

export const formatLimit = (key: SwarmLimitKey, value: number | null) => {
  if (value === null) return "None";
  return key === "maxBudgetUsd" ? formatUsd(value) : value.toLocaleString("en-US");
};

export const limitsToDraft = (limits: SwarmLimits): SwarmLimitDraft => ({
  maxBudgetUsd: limits.maxBudgetUsd?.toString() ?? "",
  maxTurnsPerWorker: limits.maxTurnsPerWorker?.toString() ?? "",
  plannedWorkers: limits.plannedWorkers.toString(),
});

/** The typed value, or undefined when it can't be used. A proposed limit can't be blanked out. */
export const parseLimit = (
  key: SwarmLimitKey,
  text: string,
  proposed: SwarmLimits,
): number | null | undefined => {
  const typed = text.trim().replace(/^\$/, "").replaceAll(",", "");
  if (typed === "") return proposed[key] === null ? null : undefined;
  return (key === "maxBudgetUsd" ? MONEY : COUNT).test(typed) ? Number(typed) : undefined;
};

export const draftToLimits = (
  draft: SwarmLimitDraft,
  proposed: SwarmLimits,
): SwarmLimits | null => {
  const maxBudgetUsd = parseLimit("maxBudgetUsd", draft.maxBudgetUsd, proposed);
  const maxTurnsPerWorker = parseLimit("maxTurnsPerWorker", draft.maxTurnsPerWorker, proposed);
  const plannedWorkers = parseLimit("plannedWorkers", draft.plannedWorkers, proposed);
  if (maxBudgetUsd === undefined || maxTurnsPerWorker === undefined) return null;
  if (plannedWorkers === undefined || plannedWorkers === null) return null;
  return { maxBudgetUsd, maxTurnsPerWorker, plannedWorkers };
};
