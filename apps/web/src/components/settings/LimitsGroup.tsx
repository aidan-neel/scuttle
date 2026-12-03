import type { ActiveLimits } from "@scuttle/contracts";
import { formatUsd } from "@/components/agents/agentCost.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";

export interface LimitRow {
  readonly title: string;
  readonly description: string;
  readonly envVar: string;
  readonly value: string;
}

const count = (value: number | null, unit: string): string =>
  value === null ? "No limit" : `${value} ${unit}`;

const dollars = (value: number | null): string => (value === null ? "No limit" : formatUsd(value));

export const limitRows = (limits: ActiveLimits): ReadonlyArray<LimitRow> => [
  {
    title: "Active workers",
    description: "Workers that can run at once, across every project.",
    envVar: "SCUTTLE_MAX_ACTIVE_WORKERS",
    value: count(limits.maxActiveWorkers, limits.maxActiveWorkers === 1 ? "worker" : "workers"),
  },
  {
    title: "Turn time",
    description: "Working time one turn can use.",
    envVar: "SCUTTLE_MAX_TURN_MINUTES",
    value: count(limits.maxTurnMinutes, "min"),
  },
  {
    title: "Worker steps",
    description: "Tool-call steps one worker can take across all its runs.",
    envVar: "SCUTTLE_WORKER_MAX_TURNS",
    value: count(limits.workerMaxTurns, limits.workerMaxTurns === 1 ? "step" : "steps"),
  },
  {
    title: "Worker budget",
    description: "What one worker can spend before it gets no more runs.",
    envVar: "SCUTTLE_WORKER_MAX_COST_USD",
    value: dollars(limits.workerMaxCostUsd),
  },
  {
    title: "Crew budget per request",
    description:
      "What the workers for one request can spend together. Your next message starts a fresh budget.",
    envVar: "SCUTTLE_CREW_MAX_COST_USD",
    value: dollars(limits.crewMaxCostUsd),
  },
  {
    title: "Review rounds per request",
    description: "Reviews a bot can start for one request. Your next message starts a fresh count.",
    envVar: "SCUTTLE_MAX_REVIEW_ROUNDS",
    value: count(limits.maxReviewRounds, limits.maxReviewRounds === 1 ? "round" : "rounds"),
  },
];

export function LimitsGroup({ limits }: { readonly limits: ActiveLimits }) {
  return (
    <SettingsGroup title="Limits">
      {limitRows(limits).map((row) => (
        <SettingsRow
          key={row.envVar}
          title={row.title}
          description={
            <>
              {row.description} Set with <span className="font-mono">{row.envVar}</span>.
            </>
          }
          control={<span className="text-label text-fg-secondary tabular-nums">{row.value}</span>}
        />
      ))}
      <p className="px-4 py-2.5 text-label text-fg-muted">
        Changes to these variables apply the next time Scuttle starts. Use 0 for no limit.
      </p>
    </SettingsGroup>
  );
}
