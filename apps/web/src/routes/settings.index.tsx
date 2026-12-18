import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveSectionId } from "@/components/settings/sections.ts";

export const Route = createFileRoute("/settings/")({
  beforeLoad: ({ search }) => {
    const section = resolveSectionId("section" in search ? search.section : undefined);
    throw redirect({
      to: "/settings/$section",
      params: { section },
      replace: true,
    });
  },
});
