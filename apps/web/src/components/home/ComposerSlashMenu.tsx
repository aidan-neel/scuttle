import {
  Chat as ChatIcon,
  GitBranch as GitBranchIcon,
  Sparkles as SparklesIcon,
  Target as TargetIcon,
  UsersGroup as UsersGroupIcon,
  Minimize as MinimizeIcon,
  Refresh as RefreshIcon,
  Command as CommandIcon,
  Microchip as MicrochipIcon,
  Lamp as LampIcon,
  EditOne as EditOneIcon,
} from "@mynaui/icons-react";
import type {
  InteractionMode,
  ModelSelection,
  ProviderSnapshot,
  ScuttleSkill,
} from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { useDisabledModels } from "@/lib/disabledModels.ts";
import { EFFORT_LABELS } from "@/lib/format.ts";
import { modelFavoriteKey } from "@/lib/modelFavorites.ts";
import { buildModelEntries, entrySearchFields, type ModelEntry } from "@/lib/modelGrouping.ts";
import { FALLBACK_TIER, queryTier, rankByQuery } from "@/lib/queryRank.ts";
import { selectActiveSkills } from "@/lib/skillSettings.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { PaletteContent, PaletteItem, PaletteSection } from "./ComposerPalette.tsx";
import { type ComposerEmbed, createPlanEmbed, createSkillEmbed } from "./composerEmbeds.ts";
import { effortFor, selectionForEntry } from "./modelEntrySelection.ts";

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
  readonly compactBusy?: boolean;
  readonly onCompact: ((focus?: string) => void) | undefined;
  readonly onClear?: (() => void) | undefined;
  readonly onNewThread: () => void;
  /** Offers the commands a thread runs itself: side chats, forks, goals and swarms. */
  readonly threadCommands?: boolean | undefined;
}

interface SlashContentOptions extends SlashOptions {
  readonly view: SlashView;
  readonly query: string;
  readonly drill: (view: SlashView) => void;
  readonly run: (action: () => void) => void;
  readonly embed: (embed: ComposerEmbed) => void;
  readonly insert: (text: string) => void;
}

interface SlashCommand extends PaletteItem {
  readonly command?: string;
}

const THREAD_COMMANDS = [
  { id: "side", label: "Open side chat", icon: ChatIcon },
  { id: "fork", label: "Fork this thread", icon: GitBranchIcon },
  { id: "fork-summary", label: "Fork with summary", icon: GitBranchIcon },
  { id: "goal", label: "Set a goal", icon: TargetIcon },
  { id: "swarm", label: "Plan a swarm", icon: UsersGroupIcon },
] as const;

const FEATURED_SKILLS: ReadonlyArray<string> = [
  "go",
  "design",
  "council",
  "research",
  "hill",
  "architect",
  "setup-models",
  "full-send",
  "full-stop",
  "babysit-pr",
  "deslop",
  "tdd",
];

const FEATURED_RANK = new Map(FEATURED_SKILLS.map((id, idx) => [id, idx]));

const skillTier = (skill: ScuttleSkill, query: string): number | null => {
  const normalized = query.toLowerCase().replace(/^skuttle:/, "scuttle:");
  const tier = queryTier([skill.command.slice(1), skill.id, skill.name], normalized);
  if (tier !== null) return tier;

  return skill.description.toLowerCase().includes(normalized) ? FALLBACK_TIER : null;
};

const commandTier = (command: SlashCommand, query: string): number | null =>
  queryTier(command.command ? [command.label, command.command.slice(1)] : [command.label], query);

const sortSkills = (skills: ReadonlyArray<ScuttleSkill>): ReadonlyArray<ScuttleSkill> =>
  skills.toSorted((a, b) => {
    const rankA = FEATURED_RANK.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rankB = FEATURED_RANK.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    return a.id.localeCompare(b.id);
  });

const skillsOutrankCommands = (bestSkill: number | null, bestCommand: number | null) =>
  bestSkill !== null && (bestCommand === null || bestSkill < bestCommand);

export function useSlashContent(options: SlashContentOptions): PaletteContent {
  const { isDisabled } = useDisabledModels();
  const skills = useWorkspaceSelector(selectActiveSkills);
  return buildSlashContent(options, isDisabled, skills);
}

export const isClearCommandPrompt = (prompt: string, attachmentCount: number): boolean =>
  attachmentCount === 0 && prompt.trim() === "/clear";

export function parseCompactCommandPrompt(
  prompt: string,
  attachmentCount: number,
): { kind: "compact"; focus: string | undefined } | { kind: "none" } {
  const text = prompt.trim();
  if (attachmentCount !== 0 || (text !== "/compact" && !text.startsWith("/compact "))) {
    return { kind: "none" };
  }
  return { kind: "compact", focus: text.slice("/compact".length).trim() || undefined };
}

export function buildSlashContent(
  {
    providers,
    modelSelection,
    onModelSelectionChange,
    interactionMode,
    onInteractionModeChange,
    onCompact,
    onClear,
    onNewThread,
    threadCommands = false,
    view,
    query,
    drill,
    run,
    embed,
    insert,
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

  const selectModel = (entry: ModelEntry) =>
    onModelSelectionChange(selectionForEntry(entry, effortFor(entry, modelSelection.effort)));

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
                badge: planOn ? "On" : undefined,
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
                hint: currentEntry?.displayName,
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
                hint: currentEffort ? EFFORT_LABELS[currentEffort] : undefined,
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
        ...(threadCommands
          ? THREAD_COMMANDS.map((command) => ({
              ...command,
              command: `/${command.id}`,
              hint: `/${command.id}`,
              onSelect: () => insert(`/${command.id} `),
            }))
          : []),
        ...(onCompact
          ? [
              {
                id: "compact",
                label: "Compact",
                command: "/compact",
                hint: "/compact",
                description:
                  "Summarize the conversation to free up context. Add text to steer the summary.",
                icon: MinimizeIcon,
                onSelect: () => run(onCompact),
              },
            ]
          : []),
        ...(onClear
          ? [
              {
                id: "clear",
                label: "Clear context",
                command: "/clear",
                hint: "/clear",
                icon: RefreshIcon,
                onSelect: () => run(onClear),
              },
            ]
          : []),
      ];
      const rankedCommands = rankByQuery(commands, normalizedQuery, (item) =>
        commandTier(item, normalizedQuery),
      );
      const rankedSkills = rankByQuery(sortSkills(skills), normalizedQuery, (skill) =>
        skillTier(skill, normalizedQuery),
      );
      const matchingSkills = rankedSkills.items.slice(0, normalizedQuery.length > 0 ? 20 : 12);
      const skillItems: ReadonlyArray<PaletteItem> = matchingSkills.map((skill) => ({
        id: `skill:${skill.id}`,
        label: skill.command,
        icon: CommandIcon,
        description: skill.description || undefined,
        onSelect: () => embed(createSkillEmbed(skill)),
      }));
      const skillsLead = skillsOutrankCommands(rankedSkills.bestTier, rankedCommands.bestTier);
      const commandSection: PaletteSection = skillsLead
        ? { label: "Commands", items: rankedCommands.items }
        : { items: rankedCommands.items };
      const skillSection: PaletteSection = { label: "Skills", items: skillItems };
      const sections = (
        skillsLead ? [skillSection, commandSection] : [commandSection, skillSection]
      ).filter((section) => section.items.length > 0);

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
        currentId: `model:${currentKey}`,
        sections: [
          {
            items: rankByQuery(entries, normalizedQuery, (entry) =>
              queryTier(entrySearchFields(entry), normalizedQuery),
            ).items.map((entry) => ({
              id: `model:${entry.key}`,
              label: entry.displayName,
              leading: (
                <BrandLogo brand={entry.provider.kind} className="size-[0.9375rem] shrink-0" />
              ),
              hint: entry.provider.name,
              badge: entry.key === currentKey ? "Current" : undefined,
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
        currentId: currentEffort ? `effort:${currentEffort}` : undefined,
        sections: [
          {
            items: rankByQuery(efforts, normalizedQuery, (effort) =>
              queryTier([EFFORT_LABELS[effort]], normalizedQuery),
            ).items.map((effort) => ({
              id: `effort:${effort}`,
              label: EFFORT_LABELS[effort],
              icon: SparklesIcon,
              badge: effort === currentEffort ? "Current" : undefined,
              onSelect: () => run(() => onModelSelectionChange({ ...modelSelection, effort })),
            })),
          },
        ],
        emptyText: "No matching levels",
      };
  }
}
