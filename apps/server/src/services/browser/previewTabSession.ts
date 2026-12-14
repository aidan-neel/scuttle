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
  updatedAt: string;
}

export const isIdle = (session: Pick<TabSession, "lastUsedAt" | "loading">, cutoff: number) =>
  !session.loading && session.lastUsedAt <= cutoff;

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
