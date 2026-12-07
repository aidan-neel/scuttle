import { createRootRoute, Outlet } from "@tanstack/react-router";
import { AuthGate } from "@/components/account/AuthGate.tsx";
import { AppShell } from "@/components/shell/AppShell.tsx";
import { ThreadFilterProvider } from "@/components/shell/threadFilter.tsx";

export const Route = createRootRoute({
  component: RootLayout,
});

function RootLayout() {
  return (
    <AuthGate>
      <ThreadFilterProvider>
        <AppShell>
          <Outlet />
        </AppShell>
      </ThreadFilterProvider>
    </AuthGate>
  );
}
