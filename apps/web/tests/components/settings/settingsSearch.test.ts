import { describe, expect, it } from "bun:test";
import {
  ALL_SECTIONS,
  filterSettingsGroups,
  matchingGroupAnchor,
  sectionById,
  settingsGroupAnchor,
} from "../../../src/components/settings/sections.ts";

const visibleSectionIds = (query: string) =>
  filterSettingsGroups(query).flatMap((group) => group.sections.map((section) => section.id));

describe("settings search group matching", () => {
  it.each([
    { query: "motion", section: "appearance", group: "motion" },
    { query: "  Reduced Motion ", section: "appearance", group: "motion" },
    { query: "dither", section: "appearance", group: "background" },
    { query: "glyph", section: "appearance", group: "background" },
    { query: "ASCII", section: "appearance", group: "background" },
    { query: "backdrop", section: "appearance", group: "background" },
    { query: "jetbrains", section: "appearance", group: "typography" },
    { query: "nord", section: "appearance", group: "theme" },
    { query: "default model", section: "general", group: "new-threads" },
    { query: "alert", section: "general", group: "notifications" },
    { query: "newline", section: "general", group: "composer" },
  ] as const)("targets the $group group when searching $query", ({ query, section, group }) => {
    expect(visibleSectionIds(query)).toContain(section);
    expect(matchingGroupAnchor(sectionById(section), query)).toBe(
      settingsGroupAnchor(section, group),
    );
  });

  it("opens the section at the top when only the section itself matches", () => {
    expect(matchingGroupAnchor(sectionById("appearance"), "appearance")).toBeUndefined();
    expect(matchingGroupAnchor(sectionById("voice"), "dictation")).toBeUndefined();
  });

  it("has no target when the query is blank", () => {
    expect(matchingGroupAnchor(sectionById("appearance"), "   ")).toBeUndefined();
  });

  it("rejects an anchor for a group the section does not declare", () => {
    expect(() => settingsGroupAnchor("appearance", "motoin")).toThrow(
      'Settings group "motoin" is missing from the "appearance" section.',
    );
  });

  it("gives every settings group a unique anchor", () => {
    const anchors = ALL_SECTIONS.flatMap((section) =>
      (section.groups ?? []).map((group) => settingsGroupAnchor(section.id, group.id)),
    );

    expect(anchors.length).toBeGreaterThan(0);
    expect(new Set(anchors).size).toBe(anchors.length);
  });
});
