import { createFileRoute, Outlet } from "@tanstack/react-router";
import { useSettingsEscape } from "@/components/shell/settingsNavigation.ts";

export const Route = createFileRoute("/settings")({
  component: SettingsLayout,
});

function SettingsLayout() {
  useSettingsEscape();
  return <Outlet />;
}
