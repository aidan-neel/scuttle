import { createHashHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { initTheme } from "./components/settings/preferences.ts";
import { getDesktopBridge } from "./lib/desktopBridge.ts";
import { installWindowDragGuard } from "./lib/desktopWindowDrag.ts";
import { scheduleRenderModeDetection } from "./lib/renderMode.ts";
import { clearStaleSkulletShapes } from "./lib/skeletonLayout.ts";
import { showBackgroundNotice } from "./lib/turnNotifications.ts";
import { prefetchInitialWorkspace } from "./lib/workspace.tsx";
import { routeTree } from "./routeTree.gen.ts";

initTheme();
scheduleRenderModeDetection();
clearStaleSkulletShapes();
prefetchInitialWorkspace();

const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  ...(window.location.protocol === "views:" ? { history: createHashHistory() } : {}),
});

const desktopBridge = getDesktopBridge();

desktopBridge?.onNavigate?.((href) => {
  void router.navigate({ href });
});

desktopBridge?.onMovedToBackground?.(() => showBackgroundNotice(desktopBridge.info?.platform));

if (desktopBridge !== null) installWindowDragGuard(desktopBridge);

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById("root");
if (rootElement !== null) {
  createRoot(rootElement).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
}
