import { createHashHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { initTheme } from "./components/settings/preferences.ts";
import { getDesktopBridge } from "./lib/desktopBridge.ts";
import { initRenderMode } from "./lib/renderMode.ts";
import { clearStaleSkulletShapes } from "./lib/skeletonLayout.ts";
import { prefetchInitialWorkspace } from "./lib/workspace.tsx";
import { routeTree } from "./routeTree.gen.ts";

initTheme();
initRenderMode();
clearStaleSkulletShapes();
prefetchInitialWorkspace();

const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  ...(window.location.protocol === "views:" ? { history: createHashHistory() } : {}),
});

getDesktopBridge()?.onNavigate?.((href) => {
  void router.navigate({ href });
});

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
