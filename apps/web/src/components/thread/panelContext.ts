import type { ApprovalId } from "@scuttle/shared/ids";
import { createContext, type RefObject, useContext } from "react";
import type { PanelLayout } from "./panelLayout.ts";

export interface ThreadPanelState {
  readonly layout: PanelLayout;
  /** The open panel hides the thread, which is inert until the panel closes. */
  readonly covered: boolean;
  readonly title: string;
  readonly inputNeeded: boolean;
  readonly onClose: () => void;
  readonly onRevealInput: () => void;
  /** Announces "Input needed" once per request. */
  readonly announce: (approvalId: ApprovalId) => void;
  readonly revealPermissionRef: RefObject<(() => void) | null>;
}

const noop = () => undefined;

export const ThreadPanelContext = createContext<ThreadPanelState>({
  layout: "beside",
  covered: false,
  title: "",
  inputNeeded: false,
  onClose: noop,
  onRevealInput: noop,
  announce: noop,
  revealPermissionRef: { current: null },
});

export const useThreadPanel = () => useContext(ThreadPanelContext);
