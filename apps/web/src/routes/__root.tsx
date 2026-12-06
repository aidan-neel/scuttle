import { createRootRoute, Outlet } from "@tanstack/react-router";
import { AppShell } from "@/components/shell/AppShell.tsx";
import { ThreadFilterProvider } from "@/components/shell/threadFilter.tsx";

export const Route = createRootRoute({
  component: RootLayout,
});

function RootLayout() {
  return (
    <ThreadFilterProvider>
      <AppShell>
        <Outlet />
      </AppShell>
    </ThreadFilterProvider>
  );
}
