import {
  SETTINGS_GROUPS,
  type SectionEntry,
  type SectionGroup,
  settingsGroupAnchor,
} from "./sections.ts";

const normalizeQuery = (query: string) => query.trim().toLowerCase();

const mentions = (texts: ReadonlyArray<string>, q: string) =>
  texts.some((text) => text.toLowerCase().includes(q));

const findMatchingGroup = (section: SectionEntry, q: string) =>
  section.groups?.find((group) => mentions([group.label, ...group.keywords], q));

export const matchingGroupAnchor = (section: SectionEntry, query: string): string | undefined => {
  const q = normalizeQuery(query);
  if (q.length === 0) return undefined;

  const group = findMatchingGroup(section, q);

  return group === undefined ? undefined : settingsGroupAnchor(section.id, group.id);
};

export const filterSettingsGroups = (query: string): ReadonlyArray<SectionGroup> => {
  const q = normalizeQuery(query);
  if (q.length === 0) return SETTINGS_GROUPS;

  const matches = (section: SectionEntry) =>
    mentions([section.label, section.description, ...section.keywords], q) ||
    findMatchingGroup(section, q) !== undefined;

  return SETTINGS_GROUPS.map((group) =>
    group.label.toLowerCase().includes(q)
      ? group
      : { ...group, sections: group.sections.filter(matches) },
  ).filter((group) => group.sections.length > 0);
};
