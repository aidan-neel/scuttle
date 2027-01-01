import type { UiIcon } from "@/components/ui/Icon.tsx";
import { PERFORMANCE_TAB_ENABLED } from "@/lib/featureFlags.ts";
import { SETTINGS_CATALOG } from "./sectionCatalog.ts";

export const SECTION_IDS = [
  "general",
  "appearance",
  "usage",
  "limits",
  "performance",
  "shortcuts",
  "voice",
  "providers",
  "secrets",
  "context",
  "mcp",
  "stack",
  "schedules",
  "skills",
  "projects",
  "git",
  "reviews",
  "updates",
  "backend",
  "developer",
  "cloud",
  "environments",
  "devices",
] as const;

export type SectionId = (typeof SECTION_IDS)[number];

interface GroupEntry {
  readonly id: string;
  readonly label: string;
  readonly keywords: ReadonlyArray<string>;
}

export interface SectionEntry {
  readonly id: SectionId;
  readonly label: string;
  readonly description: string;
  readonly icon: UiIcon;
  readonly keywords: ReadonlyArray<string>;
  readonly groups?: ReadonlyArray<GroupEntry>;
}

export interface SectionGroup {
  readonly label: string;
  readonly sections: ReadonlyArray<SectionEntry>;
}

export const SETTINGS_GROUPS: ReadonlyArray<SectionGroup> = SETTINGS_CATALOG.map((group) => ({
  ...group,
  sections: group.sections.filter(
    (section) => PERFORMANCE_TAB_ENABLED || section.id !== "performance",
  ),
}));

export const ALL_SECTIONS = SETTINGS_GROUPS.flatMap((group) => group.sections);

export const DEFAULT_SECTION: SectionId = "general";

export const parseSectionId = (value: unknown): SectionId | undefined =>
  ALL_SECTIONS.find((section) => section.id === value)?.id;

const SECTION_ALIASES: Readonly<Record<string, SectionId>> = {
  models: "providers",
  connect: "cloud",
  environment: "backend",
};

/** Old and alternate section slugs, so saved links and bookmarks still land somewhere real. */
export const resolveSectionId = (value: unknown): SectionId =>
  parseSectionId(value) ??
  (typeof value === "string" ? SECTION_ALIASES[value] : undefined) ??
  DEFAULT_SECTION;

export const sectionById = (id: SectionId): SectionEntry => {
  const entry = ALL_SECTIONS.find((section) => section.id === id);
  if (entry === undefined) throw new Error(`Settings section "${id}" is missing from the nav.`);
  return entry;
};

export const settingsGroupAnchor = (section: SectionId, group: string): string => {
  if (sectionById(section).groups?.some((entry) => entry.id === group) !== true) {
    throw new Error(`Settings group "${group}" is missing from the "${section}" section.`);
  }

  return `settings-${section}-${group}`;
};
