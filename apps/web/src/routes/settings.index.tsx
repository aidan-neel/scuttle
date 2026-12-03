import { createFileRoute, redirect } from "@tanstack/react-router";
import { DEFAULT_SECTION, parseSectionId } from "@/components/settings/sections.ts";
import { parseSettingsSearch } from "@/lib/settingsSearch.ts";

export const Route = createFileRoute("/settings/")({
  beforeLoad: ({ search }) => {
    const record = search as Record<string, unknown>;
    const section =
      parseSectionId(record["section"]) ??
      (record["section"] === "models" ? "providers" : DEFAULT_SECTION);
    throw redirect({
      to: "/settings/$section",
      params: { section },
      search: parseSettingsSearch(record),
      replace: true,
    });
  },
});
