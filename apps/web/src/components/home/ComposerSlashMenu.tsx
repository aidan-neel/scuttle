import {
  Sparkles as SparklesIcon,
  Minimize as MinimizeIcon,
  Command as CommandIcon,
  Microchip as MicrochipIcon,
  Lamp as LampIcon,
  EditOne as EditOneIcon,
} from "@mynaui/icons-react";
import type {
  EffortLevel,
  InteractionMode,
  ModelSelection,
  ProviderSnapshot,
  ScuttleSkill,
} from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { useDisabledModels } from "@/lib/disabledModels.ts";
import { EFFORT_LABELS } from "@/lib/format.ts";
import { modelFavoriteKey } from "@/lib/modelFavorites.ts";
import { buildModelEntries, entryMatches, type ModelEntry } from "@/lib/modelGrouping.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { PaletteContent, PaletteItem, PaletteSection } from "./ComposerPalette.tsx";
import { type ComposerEmbed, createPlanEmbed, createSkillEmbed } from "./composerEmbeds.ts";

export type SlashView =
  | { readonly kind: "root" }
  | { readonly kind: "model" }
  | { readonly kind: "reasoning" };

export interface SlashOptions {
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly modelSelection: ModelSelection;
  readonly onModelSelectionChange: (selection: ModelSelection) => void;
  readonly interactionMode: InteractionMode | undefined;
  readonly onInteractionModeChange: ((mode: InteractionMode) => void) | undefined;
  readonly onCompact: (() => void) | undefined;
  readonly onNewThread: () => void;
}

interface SlashContentOptions extends SlashOptions {
  readonly view: SlashView;
  readonly query: string;
  readonly drill: (view: SlashView) => void;
  readonly run: (action: () => void) => void;
  readonly embed: (embed: ComposerEmbed) => void;
}

interface SlashCommand extends PaletteItem {
  readonly command?: string;
}

const FEATURED_SKILLS: ReadonlyArray<string> = [
  "go",
  "design",
  "council",
  "research",
  "hillclimb",
  "architect",
  "setup-models",
  "full-send",
  "full-stop",
  "babysit-pr",
  "deslop",
  "tdd",
];

const FEATURED_RANK = new Map(FEATURED_SKILLS.map((id, idx) => [id, idx]));

const skillMatchesQuery = (skill: ScuttleSkill, query: string): boolean => {
  if (query.length === 0) return true;
  const normalized = query.replace(/^skuttle:/, "scuttle:");
  const bare = skill.command.slice(1).toLowerCase();
  return (
    bare.includes(normalized) ||
    skill.id.toLowerCase().includes(normalized) ||
    skill.name.toLowerCase().includes(normalized) ||
    skill.description.toLowerCase().includes(normalized)
  );
};

const sortSkills = (skills: ReadonlyArray<ScuttleSkill>): ReadonlyArray<ScuttleSkill> =>
  skills.toSorted((a, b) => {
    const rankA = FEATURED_RANK.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rankB = FEATURED_RANK.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    return a.id.localeCompare(b.id);
  });

const effortFor = (entry: ModelEntry, current: EffortLevel | undefined) =>
  current && entry.model.efforts.includes(current)
    ? current
    : (entry.model.defaultEffort ?? entry.model.efforts[0]);

const NO_COMMANDS: PaletteContent = { label: "Commands", sections: [], emptyText: "" };

export function useSlashContent(options: SlashContentOptions | null): PaletteContent {
  const { isDisabled } = useDisabledModels();
  const skills = useWorkspaceSelector((s) => s.skills);
  return options === null ? NO_COMMANDS : buildSlashContent(options, isDisabled, skills);
}

function buildSlashContent(
  {
    providers,
    modelSelection,
    onModelSelectionChange,
    interactionMode,
    onInteractionModeChange,
    onCompact,
    onNewThread,
    view,
    query,
    drill,
    run,
    embed,
  }: SlashContentOptions,
  isDisabled: (key: string) => boolean,
  skills: ReadonlyArray<ScuttleSkill>,
): PaletteContent {
  const entries = buildModelEntries(
    providers.filter((p) => p.enabled && p.status === "ready" && p.models.length > 0),
  ).filter((entry) => !isDisabled(entry.key));
  const currentKey = modelFavoriteKey(modelSelection.providerId, modelSelection.model);
  const currentEntry = entries.find((entry) => entry.key === currentKey);
  const efforts = currentEntry?.model.efforts ?? [];
  const currentEffort = currentEntry ? effortFor(currentEntry, modelSelection.effort) : undefined;
  const normalizedQuery = query.toLowerCase();
  const back = () => drill({ kind: "root" });

  const selectModel = (entry: ModelEntry) => {
    const effort = effortFor(entry, modelSelection.effort);
    onModelSelectionChange({
      providerId: entry.provider.id,
      providerKind: entry.provider.kind,
      model: entry.model.slug,
      ...(effort ? { effort } : {}),
    });
  };

  switch (view.kind) {
    case "root": {
      const planOn = interactionMode === "plan";
      const commands: ReadonlyArray<SlashCommand> = [
        ...(onInteractionModeChange
          ? [
              {
                id: "plan",
                label: "Plan mode",
                command: "/plan",
                hint: "/plan",
                icon: LampIcon,
                ...(planOn ? { badge: "On" } : {}),
                onSelect: () =>
                  planOn ? run(() => onInteractionModeChange("default")) : embed(createPlanEmbed()),
              },
            ]
          : []),
        ...(entries.length > 0
          ? [
              {
                id: "model",
                label: "Model",
                icon: MicrochipIcon,
                ...(currentEntry ? { hint: currentEntry.displayName } : {}),
                drill: true,
                onSelect: () => drill({ kind: "model" }),
              },
            ]
          : []),
        ...(efforts.length > 0
          ? [
              {
                id: "reasoning",
                label: "Reasoning",
                icon: SparklesIcon,
                ...(currentEffort ? { hint: EFFORT_LABELS[currentEffort] } : {}),
                drill: true,
                onSelect: () => drill({ kind: "reasoning" }),
              },
            ]
          : []),
        {
          id: "new",
          label: "New thread",
          command: "/new",
          hint: "/new",
          icon: EditOneIcon,
          onSelect: () => run(onNewThread),
        },
        ...(onCompact
          ? [
              {
                id: "compact",
                label: "Compact",
                command: "/compact",
                hint: "/compact",
                icon: MinimizeIcon,
                onSelect: () => run(onCompact),
              },
            ]
          : []),
      ];
      const filteredCommands = commands.filter(
        (item) =>
          item.label.toLowerCase().includes(normalizedQuery) ||
          (item.command?.slice(1).startsWith(normalizedQuery) ?? false),
      );
      const matchingSkills = sortSkills(
        skills.filter((skill) => skillMatchesQuery(skill, normalizedQuery)),
      ).slice(0, normalizedQuery.length > 0 ? 20 : 12);
      const skillItems: ReadonlyArray<PaletteItem> = matchingSkills.map((skill) => ({
        id: `skill:${skill.id}`,
        label: skill.command,
        icon: CommandIcon,
        ...(skill.description.length > 0 ? { description: skill.description } : {}),
        onSelect: () => embed(createSkillEmbed(skill)),
      }));
      const sections: PaletteSection[] = [];
      if (filteredCommands.length > 0) {
        sections.push({ items: filteredCommands });
      }
      if (skillItems.length > 0) {
        sections.push({ label: "Skills", items: skillItems });
      }
      return {
        label: "Commands",
        sections,
        emptyText: "No matching commands",
      };
    }
    case "model":
      return {
        label: "Model",
        title: "Model",
        onBack: back,
        sections: [
          {
            items: entries
              .filter((entry) => entryMatches(entry, normalizedQuery))
              .map((entry) => ({
                id: `model:${entry.key}`,
                label: entry.displayName,
                leading: (
                  <BrandLogo brand={entry.provider.kind} className="size-[0.9375rem] shrink-0" />
                ),
                hint: entry.provider.name,
                ...(entry.key === currentKey ? { badge: "Current" } : {}),
                onSelect: () => run(() => selectModel(entry)),
              })),
          },
        ],
        emptyText: "No matching models",
      };
    case "reasoning":
      return {
        label: "Reasoning",
        title: currentEntry ? `Reasoning · ${currentEntry.displayName}` : "Reasoning",
        onBack: back,
        sections: [
          {
            items: efforts
              .filter((effort) => EFFORT_LABELS[effort].toLowerCase().includes(normalizedQuery))
              .map((effort) => ({
                id: `effort:${effort}`,
                label: EFFORT_LABELS[effort],
                icon: SparklesIcon,
                ...(effort === currentEffort ? { badge: "Current" } : {}),
                onSelect: () => run(() => onModelSelectionChange({ ...modelSelection, effort })),
              })),
          },
        ],
        emptyText: "No matching levels",
      };
  }
}
