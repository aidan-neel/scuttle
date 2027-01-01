import type { ThreadId } from "@scuttle/shared/ids";
import { createContext, use } from "react";
import type { CaptainSettingsPane } from "../settings/index.ts";

export interface CaptainSettingsTarget {
  readonly threadId: ThreadId;
  readonly pane: CaptainSettingsPane;
}

type OpenCaptainSettings = (threadId: ThreadId, pane?: CaptainSettingsPane) => void;

/** Opens the settings dialog the shell hosts, from the sidebar or from any page. */
export const OpenCaptainSettingsContext = createContext<OpenCaptainSettings>(() => undefined);

export const useOpenCaptainSettings = () => use(OpenCaptainSettingsContext);
