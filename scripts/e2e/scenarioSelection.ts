import { SCENARIOS } from "./scenarios.ts";
import { parseShard, selectShard } from "./shard.ts";

export const parseOnly = (value: string | undefined): ReadonlySet<number> | null => {
  if (value === undefined) return null;
  const ids = value.split(",").map((part) => Number(part.trim() || Number.NaN));
  const unknown = ids.filter((id) => !SCENARIOS.some((scenario) => scenario.id === id));
  if (unknown.length > 0) throw new Error(`--only names no scenario for part of "${value}".`);
  return new Set(ids);
};

export const selectScenarioIds = (
  only: string | undefined,
  shard: string | undefined,
): ReadonlySet<number> | null => {
  if (shard === undefined) return parseOnly(only);
  if (only !== undefined) throw new Error("Pass either --only or --shard, not both.");

  const ids = [...new Set(SCENARIOS.map((scenario) => scenario.id))];

  return new Set(selectShard(ids, parseShard(shard)));
};

export const selectedScenarios = (only: ReadonlySet<number> | null) =>
  SCENARIOS.filter((scenario) => only === null || only.has(scenario.id));
