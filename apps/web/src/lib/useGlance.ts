import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { useEffect, useState } from "react";
import { getPlatformApi } from "./platformEvents.ts";
import { forgetPreviewTab } from "./previewTabs.ts";

type Glance =
  | { readonly kind: "picture"; readonly url: string }
  | { readonly kind: "missed" }
  | { readonly kind: "closed" };

const takeGlance = async (
  target: WorkspaceTarget,
  tabId: string,
  signal: AbortSignal,
): Promise<Glance> => {
  try {
    const api = await getPlatformApi(target);
    const response = await fetch(api.previewGlanceUrl(tabId), { signal });
    if (response.status === 404) return { kind: "closed" };
    if (!response.ok) return { kind: "missed" };
    return { kind: "picture", url: URL.createObjectURL(await response.blob()) };
  } catch {
    return { kind: "missed" };
  }
};

/** A picture of an open browser page, taken again every `everyMs` while this window is visible. */
export const useGlance = (
  target: WorkspaceTarget,
  tabId: string | null,
  everyMs: number,
): string | null => {
  const [shot, setShot] = useState<{ readonly tabId: string; readonly url: string } | null>(null);

  useEffect(() => {
    if (tabId === null) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      if (!document.hidden) {
        const glance = await takeGlance(target, tabId, abort.signal);
        if (abort.signal.aborted) {
          if (glance.kind === "picture") URL.revokeObjectURL(glance.url);
          return;
        }
        if (glance.kind === "closed") return forgetPreviewTab(target, tabId);
        if (glance.kind === "picture") setShot({ tabId, url: glance.url });
      }
      timer = setTimeout(() => void look(), everyMs);
    };
    void look();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [target, tabId, everyMs]);

  useEffect(() => {
    if (shot === null) return;
    return () => URL.revokeObjectURL(shot.url);
  }, [shot]);

  return shot !== null && (tabId === null || shot.tabId === tabId) ? shot.url : null;
};
