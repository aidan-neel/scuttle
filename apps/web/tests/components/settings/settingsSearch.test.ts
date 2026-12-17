import { describe, expect, it } from "bun:test";
import {
  ALL_SECTIONS,
  sectionById,
  settingsGroupAnchor,
} from "../../../src/components/settings/sections.ts";
import {
  filterSettingsGroups,
  matchingGroupAnchor,
} from "../../../src/components/settings/sectionSearch.ts";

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
    { query: "bayer", section: "appearance", group: "background" },
    { query: "Backdrop style", section: "appearance", group: "background" },
    { query: "glyph art", section: "appearance", group: "background" },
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

  it("routes Context & Memory as a searchable settings section", () => {
    expect(sectionById("context").label).toBe("Context & Memory");
    expect(visibleSectionIds("global context")).toContain("context");
    expect(visibleSectionIds("memories")).toContain("context");
  });

  it("gives every settings group a unique anchor", () => {
    const anchors = ALL_SECTIONS.flatMap((section) =>
      (section.groups ?? []).map((group) => settingsGroupAnchor(section.id, group.id)),
    );

    expect(anchors.length).toBeGreaterThan(0);
    expect(new Set(anchors).size).toBe(anchors.length);
  });
});

describe("settings search shortcut matching", () => {
  it.each([
    "sidebar",
    "toggle sidebar",
    "cmd b",
    "cmd+b",
    "ctrl b",
    "Ctrl+B",
    "⌘B",
    "new thread",
    "cmd n",
    "close tab",
    "cmd w",
    "alt w",
    "switch tab",
    "cmd 9",
    "last tab",
    "search",
    "settings",
    "shortcuts",
    "steer",
    "queue",
    "quit",
    "minimize",
    "upload",
    "Upload attachment",
    "attach",
    "attachment",
    "cmd /",
    "cmd+/",
    "ctrl+/",
    "⌘/",
  ])("lists the Shortcuts section when searching %s", (query) => {
    expect(visibleSectionIds(query)).toContain("shortcuts");
  });

  it.each([
    { query: "projects", first: "projects" },
    { query: "agent", first: "providers" },
    { query: "mic", first: "voice" },
    { query: "desktop", first: "general" },
    { query: "steer", first: "general" },
    { query: "enter", first: "general" },
    { query: "dither", first: "appearance" },
    { query: "model", first: "general" },
  ])("keeps $first as the first match for $query", ({ query, first }) => {
    expect(visibleSectionIds(query)[0]).toBe(first);
  });
});
