import { describe, expect, it } from "bun:test";
import {
  ALL_SECTIONS,
  parseSectionId,
  resolveSectionId,
  SETTINGS_GROUPS,
} from "../../../src/components/settings/sections.ts";
import { filterSettingsGroups } from "../../../src/components/settings/sectionSearch.ts";
import { PERFORMANCE_TAB_ENABLED } from "../../../src/lib/featureFlags.ts";

const visibleSectionIds = (query: string) =>
  filterSettingsGroups(query).flatMap((group) => group.sections.map((section) => section.id));

describe("Performance settings tab feature flag", () => {
  it("stays off by default", () => {
    expect(PERFORMANCE_TAB_ENABLED).toBe(false);
  });

  it("hides performance from the nav groups and section list while flagged off", () => {
    const groupedIds = SETTINGS_GROUPS.flatMap((group) =>
      group.sections.map((section) => section.id),
    );

    expect(groupedIds.includes("performance")).toBe(PERFORMANCE_TAB_ENABLED);
    expect(ALL_SECTIONS.map((section) => section.id).includes("performance")).toBe(
      PERFORMANCE_TAB_ENABLED,
    );
  });

  it("hides performance from settings search while flagged off", () => {
    expect(visibleSectionIds("performance").includes("performance")).toBe(PERFORMANCE_TAB_ENABLED);
    expect(visibleSectionIds("tok/s").includes("performance")).toBe(PERFORMANCE_TAB_ENABLED);
  });

  it("rejects the performance slug and resolves it to general while flagged off", () => {
    expect(parseSectionId("performance")).toBe(PERFORMANCE_TAB_ENABLED ? "performance" : undefined);
    expect(resolveSectionId("performance")).toBe(
      PERFORMANCE_TAB_ENABLED ? "performance" : "general",
    );
  });

  it("keeps every other section reachable while flagged off", () => {
    expect(parseSectionId("general")).toBe("general");
    expect(parseSectionId("usage")).toBe("usage");
    expect(resolveSectionId("usage")).toBe("usage");
  });
});
