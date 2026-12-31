import { omitUndefined } from "@scuttle/shared/object";
import type { EffortLevel, ProviderModel } from "@scuttle/contracts";
import { ALL_EFFORT_LEVELS } from "./catalog.ts";
import { asString, isObject } from "./guards.ts";

export const toEffort = (value: unknown) =>
  typeof value === "string"
    ? ALL_EFFORT_LEVELS.find((level) => level === value.toLowerCase())
    : undefined;

const THINKING_IDS = new Set(["thought_level", "thinking", "reasoning_effort", "effort"]);

const findConfigOption = (
  sessionResult: unknown,
  match: (option: Record<string, unknown>) => boolean,
) =>
  isObject(sessionResult) && Array.isArray(sessionResult.configOptions)
    ? sessionResult.configOptions.find(
        (option): option is Record<string, unknown> => isObject(option) && match(option),
      )
    : undefined;

export const findThinkingOption = (sessionResult: unknown) =>
  findConfigOption(
    sessionResult,
    (option) => THINKING_IDS.has(asString(option.id) ?? "") || option.category === "thought_level",
  );

const findModelOption = (sessionResult: unknown) =>
  findConfigOption(sessionResult, (option) => option.id === "model" || option.category === "model");

export const currentAcpModel = (sessionResult: unknown) =>
  asString(findModelOption(sessionResult)?.currentValue) ??
  (isObject(sessionResult) && isObject(sessionResult.models)
    ? asString(sessionResult.models.currentModelId)
    : undefined);

const pushModels = (
  items: ReadonlyArray<unknown>,
  currentModel: string | undefined,
  efforts: ReadonlyArray<EffortLevel>,
  defaultEffort: EffortLevel | undefined,
  flat = false,
): ProviderModel[] => {
  const models: ProviderModel[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!isObject(item)) continue;
    for (const entry of !flat && Array.isArray(item.options) ? item.options : [item]) {
      if (!isObject(entry)) continue;
      const slug = asString(flat ? entry.modelId : entry.value) ?? asString(entry.id);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      models.push({
        slug,
        name: asString(entry.name) ?? slug,
        ...(slug === currentModel ? { isDefault: true } : {}),
        efforts: [...efforts],
        ...omitUndefined({ defaultEffort }),
      });
    }
  }
  return models;
};

const advertisedEfforts = (thinkingOption: Record<string, unknown> | undefined) => {
  const efforts = new Set<EffortLevel>();
  if (!Array.isArray(thinkingOption?.options)) return [];
  for (const option of thinkingOption.options) {
    const effort = isObject(option) ? toEffort(option.value ?? option.id) : undefined;
    if (effort) efforts.add(effort);
  }
  return ALL_EFFORT_LEVELS.filter((level) => efforts.has(level));
};

const FALLBACK_DEFAULT_EFFORTS: ReadonlyArray<EffortLevel> = ["high", "medium"];

export const acpModelEfforts = (sessionResult: unknown) => {
  const thinkingOption = findThinkingOption(sessionResult);
  const efforts = advertisedEfforts(thinkingOption);
  const current = thinkingOption ? toEffort(thinkingOption.currentValue) : undefined;
  const defaultEffort =
    current && efforts.includes(current)
      ? current
      : (FALLBACK_DEFAULT_EFFORTS.find((level) => efforts.includes(level)) ?? efforts[0]);
  return { efforts, defaultEffort };
};

export const extractAcpModels = (
  sessionResult: unknown,
  fallback: ReadonlyArray<ProviderModel>,
): ReadonlyArray<ProviderModel> => {
  if (!isObject(sessionResult)) return fallback;

  const { efforts, defaultEffort } = acpModelEfforts(sessionResult);
  const modelOption = findModelOption(sessionResult);
  const legacyModels = isObject(sessionResult.models) ? sessionResult.models : undefined;
  const models =
    modelOption && Array.isArray(modelOption.options)
      ? pushModels(modelOption.options, asString(modelOption.currentValue), efforts, defaultEffort)
      : legacyModels && Array.isArray(legacyModels.availableModels)
        ? pushModels(
            legacyModels.availableModels,
            asString(legacyModels.currentModelId),
            efforts,
            defaultEffort,
            true,
          )
        : [];
  return models.length > 0 ? models : fallback;
};
