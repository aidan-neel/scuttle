import type { BulkThreadActionRequest, Folder, Thread } from "@scuttle/contracts";
import type { FolderId, ThreadId } from "@scuttle/shared/ids";
import { createContext, use } from "react";
import type { UnifiedThreadRow } from "@/lib/fleetSelectors.ts";
import type { PrChipState } from "../primitives/index.ts";
import type { CaptainItem } from "./sidebarModel.ts";
import type { SidebarPrefs } from "./sidebarPrefs.ts";
import type { SidebarSelection } from "./useSelection.ts";

type WithoutIds<T> = T extends unknown ? Omit<T, "threadIds"> : never;
export type ThreadChange = WithoutIds<Exclude<BulkThreadActionRequest, { action: "delete" }>>;

export type RemoteChange = "pin" | "unpin" | "settle" | "unsettle" | "archive";

/** Each resolves to false when it failed; the sidebar reports the failure itself. */
export interface SidebarActions {
  readonly changeThreads: (
    threadIds: ReadonlyArray<ThreadId>,
    change: ThreadChange,
  ) => Promise<boolean>;
  readonly deleteThreads: (threadIds: ReadonlyArray<ThreadId>) => Promise<boolean>;
  readonly changeRemote: (row: UnifiedThreadRow, action: RemoteChange) => Promise<boolean>;
  readonly settleThread: (threadId: ThreadId) => Promise<boolean>;
  readonly reopenThread: (threadId: ThreadId) => Promise<boolean>;
  readonly archiveSettled: () => Promise<boolean>;
  readonly promote: (thread: Thread) => Promise<boolean>;
  readonly demote: (captainId: ThreadId) => Promise<boolean>;
  readonly createFolder: (name: string) => Promise<boolean>;
  readonly renameFolder: (folderId: FolderId, name: string) => Promise<boolean>;
  readonly collapseFolder: (folderId: FolderId, collapsed: boolean) => Promise<boolean>;
  readonly deleteFolder: (folderId: FolderId) => Promise<boolean>;
}

export type SidebarConfirm =
  | { readonly kind: "delete-threads"; readonly threadIds: ReadonlyArray<ThreadId> }
  | { readonly kind: "delete-folder"; readonly folder: Folder; readonly count: number }
  | { readonly kind: "demote"; readonly captain: CaptainItem };

/** Row menu entries whose dialogs live outside the sidebar. */
export interface ThreadRowExtras {
  readonly onRename: (thread: Thread) => void;
  readonly workerCount: (thread: Thread) => number;
  readonly onOpenWorkers: (thread: Thread) => void;
}

export interface SidebarContextValue {
  readonly activeThreadId: string | null;
  readonly density: SidebarPrefs["density"];
  readonly prStates: Readonly<Record<string, PrChipState>>;
  readonly visibleCaptains: ReadonlyMap<string, CaptainItem>;
  readonly captains: ReadonlyArray<CaptainItem>;
  readonly folders: ReadonlyArray<Folder>;
  readonly tags: ReadonlyArray<string>;
  readonly selection: SidebarSelection;
  readonly actions: SidebarActions;
  /** Settles with Undo, and moves focus on from the row. */
  readonly settle: (thread: Thread) => void;
  readonly settleRemote: (row: UnifiedThreadRow) => void;
  readonly confirm: (confirm: SidebarConfirm) => void;
  readonly renamingFolderId: FolderId | null;
  readonly setRenamingFolderId: (folderId: FolderId | null) => void;
  readonly onOpenCaptainSettings: ((captainId: ThreadId) => void) | undefined;
  readonly rowExtras: ThreadRowExtras | undefined;
}

export const SidebarContext = createContext<SidebarContextValue | null>(null);

export function useSidebar(): SidebarContextValue {
  const value = use(SidebarContext);
  if (value === null) throw new Error("SidebarContext is missing.");
  return value;
}
