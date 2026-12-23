import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ALL_SECTIONS, SETTINGS_GROUPS } from "../../../src/components/settings/sections.ts";
import { SettingsSidebarSkeleton } from "../../../src/components/ui/SkeletonSamples.tsx";

const markup = renderToStaticMarkup(<SettingsSidebarSkeleton />);

const decode = (text: string) => text.replaceAll("&amp;", "&");

const textOf = (pattern: RegExp) =>
  [...markup.matchAll(pattern)].map((match) => decode(match[1] ?? ""));

const groupLabels = textOf(/<div class="px-2 pb-1 text-meta font-medium text-fg-muted">([^<]*)</g);
const sectionLabels = textOf(/<span class="truncate">([^<]*)<\/span>/g);

describe("SettingsSidebarSkeleton", () => {
  test("shows every settings group, in nav order", () => {
    expect(groupLabels).toHaveLength(SETTINGS_GROUPS.length);
    expect(groupLabels).toEqual(SETTINGS_GROUPS.map((group) => group.label));
  });

  test("shows one row per settings section, so a new section flags a stale skeleton", () => {
    expect(sectionLabels).toHaveLength(ALL_SECTIONS.length);
    expect(sectionLabels).toEqual(ALL_SECTIONS.map((section) => section.label));
  });

  test("mirrors the live nav's search field, scroll container, icon, and row sizes", () => {
    expect(markup).toContain('class="h-8 w-full rounded-row"');
    expect(markup).toContain(
      "scrollbar-none flex min-h-0 flex-1 flex-col gap-4 overflow-hidden pt-2 pb-4",
    );
    expect(markup.match(/size-\[0\.9375rem\] shrink-0 rounded-\[4px\]/g)).toHaveLength(
      ALL_SECTIONS.length,
    );
    expect(markup.match(/flex h-\[1\.875rem\] items-center gap-2 rounded-row px-2/g)).toHaveLength(
      ALL_SECTIONS.length,
    );
  });
});
