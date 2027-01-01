import type { ProviderKind } from "@scuttle/contracts";
import type { WorkerLook } from "@/components/agents/workerLook.ts";
import { PROVIDER_META } from "@/components/settings/usage/usageFormat.ts";

export interface HubRequest {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
}

export interface HubGoal {
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly target: string;
  readonly targetValue: number;
  readonly points: ReadonlyArray<number>;
}

export interface HubLimit {
  readonly provider: ProviderKind;
  readonly usedPercent: number;
}

export interface HubSubagent {
  readonly id: string;
  readonly name: string;
  readonly look: WorkerLook;
  readonly provider: ProviderKind;
  readonly working: boolean;
}

export interface HubPullRequest {
  readonly number: number;
  readonly title: string;
  readonly state: "open" | "draft" | "merged" | "closed";
  /** Null when the forge has not reported the size of the change. */
  readonly changes: { readonly additions: number; readonly deletions: number } | null;
}

export interface HubPage {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
}

export interface HubDiff {
  readonly branch: string;
  readonly fileCount: number;
}

export interface HubService {
  readonly id: string;
  readonly name: string;
  readonly slot: string;
  readonly port: number;
  /** Null when nothing reports whether it runs. */
  readonly status: "ready" | "starting" | "failed" | null;
}

export interface HubData {
  readonly requests: ReadonlyArray<HubRequest>;
  readonly goals: ReadonlyArray<HubGoal>;
  readonly limits: ReadonlyArray<HubLimit>;
  readonly limitsResetAt: string | null;
  readonly subagents: ReadonlyArray<HubSubagent>;
  readonly pullRequests: ReadonlyArray<HubPullRequest>;
  readonly pages: ReadonlyArray<HubPage>;
  readonly diffs: ReadonlyArray<HubDiff>;
  readonly services: ReadonlyArray<HubService>;
}

export const HUB_TILES = ["preview", "design", "terminal", "files", "side-chat"] as const;
export type HubTile = (typeof HUB_TILES)[number];

export const HUB_TILE_LABELS: Record<HubTile, string> = {
  preview: "Preview",
  design: "Design",
  terminal: "Terminal",
  files: "Files",
  "side-chat": "Side chat",
};

const wordsIn = (query: string) => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** Every word of the query has to appear somewhere in the item, in any order. */
const matcher = (query: string) => {
  const words = wordsIn(query);
  return (...fields: ReadonlyArray<string>): boolean => {
    const text = fields.join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  };
};

export interface HubResults {
  readonly tiles: ReadonlyArray<HubTile>;
  readonly data: HubData;
  readonly empty: boolean;
}

/** Section names match too, so "services" lists every service. */
export const filterHub = (data: HubData, query: string): HubResults => {
  const matches = matcher(query);
  const providerName = (provider: ProviderKind) => PROVIDER_META[provider].label;
  const tiles = HUB_TILES.filter((tile) => matches(HUB_TILE_LABELS[tile]));
  const filtered: HubData = {
    requests: data.requests.filter((item) => matches("Needs you", item.title)),
    goals: data.goals.filter((item) => matches("Goals", item.name)),
    limits: data.limits.filter((item) => matches("Limits", providerName(item.provider))),
    limitsResetAt: data.limitsResetAt,
    subagents: data.subagents.filter((item) =>
      matches("Subagents", item.name, providerName(item.provider)),
    ),
    pullRequests: data.pullRequests.filter((item) =>
      matches("Pull requests", item.title, `#${item.number}`, item.state),
    ),
    pages: data.pages.filter((item) => matches("Pages", item.title)),
    diffs: data.diffs.filter((item) => matches("Diffs", item.branch)),
    services: data.services.filter((item) =>
      matches("Services", item.name, item.slot, `:${item.port}`),
    ),
  };
  const sections = [
    filtered.requests,
    filtered.goals,
    filtered.limits,
    filtered.subagents,
    filtered.pullRequests,
    filtered.pages,
    filtered.diffs,
    filtered.services,
  ];
  return {
    tiles,
    data: filtered,
    empty: tiles.length === 0 && sections.every((section) => section.length === 0),
  };
};

const CHART = { left: 4, right: 180, top: 6, bottom: 66 } as const;

/** Places a goal's history and its target on one scale, in the sparkline's own units. */
export const sparkline = (points: ReadonlyArray<number>, target: number) => {
  const values = [...points, target];
  const low = Math.min(...values);
  const range = Math.max(...values) - low || 1;
  const y = (value: number) => CHART.bottom - ((value - low) / range) * (CHART.bottom - CHART.top);
  const step = points.length > 1 ? (CHART.right - CHART.left) / (points.length - 1) : 0;
  const line = points.map((value, index) => ({
    x: points.length > 1 ? CHART.left + index * step : CHART.right,
    y: y(value),
  }));
  return { line, targetY: y(target) };
};
