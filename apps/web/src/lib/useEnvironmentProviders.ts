import type { ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { useSyncExternalStore } from "react";
import { useFleet } from "./fleet.tsx";
import { pickBestSelection } from "./modelSelection.ts";
import { useWorkspaceSelector } from "./workspace.tsx";

export interface EnvironmentProviderState {
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly defaultModelSelection: ModelSelection;
}

const NOOP_SUBSCRIBE = () => () => {};

/** Returns the installed providers and model default for a chosen machine (`null` = this machine). */
export function useEnvironmentProviders(environmentId: string | null): EnvironmentProviderState {
  const localProviders = useWorkspaceSelector((s) => s.providers);
  const localSelection = useWorkspaceSelector((s) => s.defaultModelSelection);
  const { remotes, selfId } = useFleet();
  const remote =
    environmentId !== null && environmentId !== selfId
      ? (remotes.get(environmentId) ?? null)
      : null;

  const remoteProviders = useSyncExternalStore(
    remote ? remote.store.subscribe : NOOP_SUBSCRIBE,
    () => (remote ? remote.store.getState().providers : null),
    () => null,
  );
  const remoteSelection = useSyncExternalStore(
    remote ? remote.store.subscribe : NOOP_SUBSCRIBE,
    () => (remote ? remote.store.getState().defaultModelSelection : null),
    () => null,
  );

  if (remote !== null && remoteProviders !== null && remoteProviders.length > 0) {
    return {
      providers: remoteProviders,
      defaultModelSelection: remoteSelection ?? pickBestSelection(remoteProviders, localSelection),
    };
  }

  return { providers: localProviders, defaultModelSelection: localSelection };
}
