import {
  EffortLevel,
  MODEL_TIER_SIZES,
  type ModelSelection,
  type ModelTierConfig,
  type ModelTierSize,
  type ProviderConfig,
  type ProviderKind,
  ReasoningBudget,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { isAntigravityInstance } from "../providers/antigravityPolicy.ts";
import { getBuiltInProviderSpec } from "../providers/catalog.ts";
import { slugifyProviderId } from "./providerConfigHelpers.ts";

export const ASTACK_SECTIONS = ["scuttle", "t3-code", "claude-code"] as const;
type AstackSection = (typeof ASTACK_SECTIONS)[number];

export interface AstackModelRef {
  readonly provider: string;
  readonly model: string;
  readonly effort?: EffortLevel;
}

export interface AstackModels {
  readonly section: AstackSection | null;
  readonly budget?: ReasoningBudget;
  readonly sizes: Partial<Record<ModelTierSize, AstackModelRef>>;
  readonly panel: ReadonlyArray<AstackModelRef>;
  readonly council: ReadonlyArray<AstackModelRef>;
}

export type AstackProvider = Pick<
  ProviderConfig,
  "id" | "kind" | "enabled" | "binaryPath" | "acpAgentId"
>;

const decodeEffort = Schema.decodeUnknownOption(EffortLevel);
const decodeBudget = Schema.decodeUnknownOption(ReasoningBudget);

const parseRef = (entry: string, section: AstackSection): AstackModelRef | undefined => {
  const [target, ...options] = entry.trim().split(/\s+/);
  if (!target || target.toLowerCase() === "inherit") return undefined;
  const slash = target.indexOf("/");
  // Claude Code entries are bare model aliases; every other harness names its provider.
  if (slash === -1 && section !== "claude-code") return undefined;
  const provider = slash === -1 ? "claude" : target.slice(0, slash);
  const model = target.slice(slash + 1);
  if (provider === "" || model === "") return undefined;
  const effort = options
    .map((option) => /^(?:effort|reasoningEffort)=(.+)$/.exec(option)?.[1])
    .map((value) => decodeEffort(value))
    .find((value) => value._tag === "Some");
  return { provider, model, ...(effort?._tag === "Some" ? { effort: effort.value } : {}) };
};

const splitSections = (text: string) => {
  const preamble: string[] = [];
  const sections = new Map<string, string[]>();
  let lines = preamble;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)?.[1]?.toLowerCase();
    if (heading === undefined) {
      lines.push(line);
      continue;
    }
    lines = sections.get(heading) ?? [];
    sections.set(heading, lines);
  }
  return { preamble, sections };
};

const readKeys = (lines: ReadonlyArray<string>): ReadonlyMap<string, string> =>
  new Map(
    lines.flatMap((line) => {
      const match = /^([a-z]+):\s*(.+?)\s*$/.exec(line);
      return match ? [[match[1]!, match[2]!] as const] : [];
    }),
  );

export const parseAstackModels = (text: string): AstackModels => {
  const { preamble, sections } = splitSections(text);
  const section = ASTACK_SECTIONS.find((name) => sections.has(name)) ?? null;
  const keys = new Map([
    ...readKeys(preamble),
    ...readKeys(section ? (sections.get(section) ?? []) : []),
  ]);
  const budget = decodeBudget(keys.get("budget"));
  const base = budget._tag === "Some" ? { budget: budget.value } : {};
  if (section === null) return { section, ...base, sizes: {}, panel: [], council: [] };

  const sizes: Partial<Record<ModelTierSize, AstackModelRef>> = {};
  for (const size of MODEL_TIER_SIZES) {
    const value = keys.get(size);
    const ref = value ? parseRef(value, section) : undefined;
    if (ref) sizes[size] = ref;
  }
  const seats = (key: "panel" | "council") =>
    (keys.get(key) ?? "").split(",").flatMap((entry) => {
      const ref = parseRef(entry, section);
      return ref ? [ref] : [];
    });
  return { section, ...base, sizes, panel: seats("panel"), council: seats("council") };
};

const PROVIDER_FAMILIES: ReadonlyArray<readonly [RegExp, ProviderKind]> = [
  [/^claude(?:agent)?(?:_(.+))?$/i, "claude"],
  [/^codex(?:_(.+))?$/i, "codex"],
  [/^opencode(?:_(.+))?$/i, "opencode"],
  [/^copilot(?:_(.+))?$/i, "copilot"],
];

const findProvider = (
  ref: string,
  providers: ReadonlyArray<AstackProvider>,
): AstackProvider | undefined => {
  const exact = providers.find((provider) => provider.id === ref);
  if (exact) return exact;
  const acpSlug = /^acpRegistry_(.+)$/i.exec(ref)?.[1]?.toLowerCase();
  if (acpSlug !== undefined) {
    return providers.find(
      (provider) =>
        provider.kind === "acp-registry" &&
        (provider.acpAgentId?.toLowerCase() === acpSlug ||
          provider.id === `acp-${slugifyProviderId(acpSlug)}`),
    );
  }
  for (const [pattern, kind] of PROVIDER_FAMILIES) {
    const match = pattern.exec(ref);
    if (!match) continue;
    const family = providers.filter((provider) => provider.kind === kind);
    const suffix = match[1] ? slugifyProviderId(match[1]) : null;
    const account = suffix
      ? family.find((provider) => [suffix, `${kind}-${suffix}`].includes(provider.id))
      : undefined;
    return account ?? family.find((provider) => provider.id === kind) ?? family[0];
  }
  return undefined;
};

const claudeModelSlug = (model: string): string =>
  getBuiltInProviderSpec("claude").fallbackModels.find((entry) =>
    entry.slug.startsWith(`claude-${model}-`),
  )?.slug ?? model;

/**
 * Maps parsed references onto Scuttle's providers. References to providers that are missing,
 * disabled or Antigravity are dropped, so a slot never points at something a worker cannot run.
 */
export const resolveAstackModelTiers = (
  models: AstackModels,
  providers: ReadonlyArray<AstackProvider>,
): ModelTierConfig => {
  const usable = providers.filter(
    (provider) => provider.enabled && !isAntigravityInstance(provider),
  );
  const resolve = (ref: AstackModelRef | undefined): ModelSelection | undefined => {
    const provider = ref ? findProvider(ref.provider, usable) : undefined;
    if (!ref || !provider) return undefined;
    return {
      providerId: provider.id,
      providerKind: provider.kind,
      model: provider.kind === "claude" ? claudeModelSlug(ref.model) : ref.model,
      ...(ref.effort ? { effort: ref.effort } : {}),
    };
  };
  const resolveSeats = (refs: ReadonlyArray<AstackModelRef>): ReadonlyArray<ModelSelection> => {
    const seats = new Map<string, ModelSelection>();
    for (const ref of refs) {
      const seat = resolve(ref);
      if (seat) seats.set(JSON.stringify(seat), seat);
    }
    return [...seats.values()];
  };

  const sizes: Partial<Record<ModelTierSize, ModelSelection>> = {};
  for (const size of MODEL_TIER_SIZES) {
    const selection = resolve(models.sizes[size]);
    if (selection) sizes[size] = selection;
  }
  const panel = resolveSeats(models.panel);
  const council = resolveSeats(models.council);
  return {
    ...(models.budget ? { budget: models.budget } : {}),
    ...sizes,
    ...(panel.length > 0 ? { panel } : {}),
    ...(council.length > 0 ? { council } : {}),
  };
};
