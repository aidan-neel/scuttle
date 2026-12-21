import type { ThreadDetail } from "@scuttle/contracts";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { FleetAgentsContext, useAgentDirectory } from "./useFleetThreads.ts";
import { FleetProvider } from "./fleet.tsx";
import { LiveStoreContext } from "./liveStore.ts";
import { TargetContext } from "./workspaceScope.ts";
import {
  initialWorkspaceController,
  attachLocal,
  type WorkspaceController,
} from "./workspaceController.ts";
import type { WorkspaceState } from "./workspaceReducer.ts";
import type { Workspace, WorkspaceActions } from "./workspaceTypes.ts";

export { useRemoteWorkspace } from "./fleet.tsx";
export { prefetchInitialWorkspace } from "./workspaceController.ts";
export { useWorkspaceTarget } from "./workspaceScope.ts";
export type { WorkspaceState } from "./workspaceReducer.ts";
export type { LoadOptions, Workspace, WorkspaceActions } from "./workspaceTypes.ts";

const ControllerContext = createContext<WorkspaceController | null>(null);

export function WorkspaceBoundary({
  controller,
  children,
}: {
  controller: WorkspaceController;
  children: ReactNode;
}) {
  return (
    <ControllerContext value={controller}>
      <TargetContext value={controller.target}>
        <LiveStoreContext value={controller.liveStore}>{children}</LiveStoreContext>
      </TargetContext>
    </ControllerContext>
  );
}

function FleetAgents({ children }: { children: ReactNode }) {
  const directory = useAgentDirectory();
  return <FleetAgentsContext value={directory}>{children}</FleetAgentsContext>;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(initialWorkspaceController);
  useEffect(() => attachLocal(controller), [controller]);

  return (
    <WorkspaceBoundary controller={controller}>
      <FleetProvider local={controller}>
        <FleetAgents>{children}</FleetAgents>
      </FleetProvider>
    </WorkspaceBoundary>
  );
}

export function useActiveWorkspace() {
  const controller = use(ControllerContext);
  if (!controller) throw new Error("WorkspaceProvider is missing.");

  return controller;
}

export function useWorkspaceActions(): WorkspaceActions {
  return useActiveWorkspace().actions;
}

export function useWorkspaceSelector<T>(selector: (state: WorkspaceState) => T): T {
  const { store } = useActiveWorkspace();
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}

const noopSubscribe = () => () => undefined;

export function useOptionalWorkspaceSelector<T>(
  selector: (state: WorkspaceState) => T,
  fallback: T,
): T {
  const controller = use(ControllerContext);
  return useSyncExternalStore(
    controller ? controller.store.subscribe : noopSubscribe,
    () => (controller ? selector(controller.store.getState()) : fallback),
    () => (controller ? selector(controller.store.getState()) : fallback),
  );
}

export function useThreadDetail(threadId: string): ThreadDetail | undefined {
  return useWorkspaceSelector((state) => state.threadDetails[threadId]);
}

export function useWorkspace(): Workspace {
  const state = useWorkspaceSelector((s) => s);
  const actions = useWorkspaceActions();
  return { ...state, ...actions };
}
