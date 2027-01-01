import { BrowserErrorDeltaTracker, observeBrowserErrors } from "../review/proof/browserProof.ts";
import type {
  PreviewColorScheme,
  PreviewConsoleEntry,
  PreviewNetworkError,
  PreviewTab,
  PreviewViewportPreset,
} from "@scuttle/contracts";
import type { PreviewTabId, ThreadId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import type { CdpPageHandle } from "./CdpBrowserEngine.ts";

export interface TabSession {
  readonly id: PreviewTabId;
  readonly threadId?: ThreadId;
  readonly page: CdpPageHandle;
  readonly errors: BrowserErrorDeltaTracker;
  readonly consoleErrors: Array<PreviewConsoleEntry>;
  readonly networkErrors: Array<PreviewNetworkError>;
  readonly requestMethods: Map<string, string>;
  readonly unsubscribers: Array<() => void>;
  url: string;
  title: string;
  loading: boolean;
  width: number;
  height: number;
  mobile: boolean;
  preset?: PreviewViewportPreset;
  colorScheme: PreviewColorScheme;
  revision: number;
  lastUsedAt: number;
  /** An agent opened it only for its current turn. */
  closesWithTurn: boolean;
  changedAtMs: number;
  viewedAtMs: number | null;
  updatedAt: string;
}

/** `turn` tabs close when their thread's turn ends, unless the user is looking at them. */
export type PreviewLifetime = "turn" | "kept";

type NewTab = Pick<
  TabSession,
  "id" | "threadId" | "page" | "url" | "width" | "height" | "mobile" | "preset" | "closesWithTurn"
>;

export const createTabSession = (tab: NewTab): TabSession => {
  const errors = new BrowserErrorDeltaTracker(200);
  const openedAtMs = Date.now();

  return {
    ...tab,
    consoleErrors: [],
    networkErrors: [],
    requestMethods: new Map(),
    errors,
    unsubscribers: [...observeBrowserErrors(tab.page, errors)],
    title: "",
    loading: false,
    colorScheme: "system",
    revision: 0,
    lastUsedAt: openedAtMs,
    changedAtMs: openedAtMs,
    viewedAtMs: null,
    updatedAt: new Date(openedAtMs).toISOString(),
  };
};

export const isIdle = (session: Pick<TabSession, "lastUsedAt" | "loading">, cutoff: number) =>
  !session.loading && session.lastUsedAt <= cutoff;

const VIEW_LAG_MS = 5_000;

/** The browser pane fetches a screenshot after every change, so one that kept up is on screen. */
export const isBeingViewed = (session: Pick<TabSession, "changedAtMs" | "viewedAtMs">): boolean =>
  session.viewedAtMs !== null && session.viewedAtMs >= session.changedAtMs - VIEW_LAG_MS;

export const syncPageMeta = async (session: TabSession): Promise<void> => {
  try {
    const meta = await session.page.evaluate<{ url?: string; title?: string }>(
      "({ url: location.href, title: document.title || '' })",
    );
    if (typeof meta?.url === "string" && meta.url.length > 0) session.url = meta.url;
    if (typeof meta?.title === "string") session.title = meta.title;
  } catch {
    // Page may be mid-navigation; retain last known metadata.
  }
};

export const toPreviewTab = (session: TabSession): PreviewTab => ({
  id: session.id,
  ...omitUndefined({ threadId: session.threadId }),
  url: session.url,
  title: session.title,
  loading: session.loading,
  width: session.width,
  height: session.height,
  mobile: session.mobile,
  ...omitUndefined({ preset: session.preset }),
  colorScheme: session.colorScheme,
  consoleErrorCount: session.consoleErrors.length,
  networkErrorCount: session.networkErrors.length,
  revision: session.revision,
  updatedAt: session.updatedAt,
});
