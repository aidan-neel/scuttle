import { resourceValue } from "@scuttle/client-runtime";
import {
  type EnvironmentConnection,
  FleetEnvironmentList,
  type FleetEnvironment,
  type EnvironmentId,
  isSshEnvironmentId,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  createContext,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { resolveDesktopServerUrl } from "./desktopBridge.ts";
import { createResourceCache, pollWhileVisible, useResource } from "./resourceCache.ts";
import { useCloudFleetState } from "./useCloudFleetState.ts";
import { createWorkspaceController, type WorkspaceController } from "./workspaceController.ts";

const REFRESH_MS = 30_000;
const CONNECTING_REFRESH_MS = 2_000;
const SIGNED_OUT_KEY = "signed-out";

const decodeFleet = Schema.decodeUnknownSync(FleetEnvironmentList);
let nextFleetFresh = false;
const fleetCache = createResourceCache<FleetEnvironmentList>({
  fetch: async () => {
    const fresh = nextFleetFresh;
    nextFleetFresh = false;
    const base = await resolveDesktopServerUrl();
    const response = await fetch(
      `${base ?? ""}/api/environments`,
      fresh ? { headers: { "cache-control": "no-cache" } } : undefined,
    );
    if (!response.ok) throw new Error("Couldn’t load linked machines.");
    return decodeFleet(await response.json());
  },
  describeError: () => "Couldn’t load linked machines. Check your connection and try again.",
});

export const resetSignedOutFleet = () => fleetCache.evict(SIGNED_OUT_KEY);

type Controllers = ReadonlyMap<string, WorkspaceController>;
interface Fleet {
  readonly cloud: ReturnType<typeof useCloudFleetState> | null;
  readonly hasMultipleEnvironments: boolean;
  readonly machines: readonly FleetEnvironment[];
  readonly selfId: EnvironmentId | null;
  readonly local: WorkspaceController | null;
  readonly remotes: Controllers;
  readonly loading: boolean;
  readonly error: string | null;
  readonly refreshFleet: () => void;
}

const FleetContext = createContext<Fleet>({
  cloud: null,
  hasMultipleEnvironments: false,
  machines: [],
  selfId: null,
  local: null,
  remotes: new Map(),
  loading: false,
  error: null,
  refreshFleet: () => {},
});

export const useFleet = () => use(FleetContext);
export const useRemoteWorkspace = (environmentId: string) => useFleet().remotes.get(environmentId);

function Connection({ controller }: { controller: WorkspaceController }) {
  const { store, actions } = controller;
  const epoch = useSyncExternalStore(store.subscribe, () => store.getState().syncEpoch);
  useEffect(() => controller.start(), [controller]);
  useEffect(() => {
    void actions.loadDelegationLinks();
  }, [actions, epoch]);
  return null;
}

export function FleetProvider({
  children,
  local,
}: {
  children: ReactNode;
  local: WorkspaceController;
}) {
  const cloud = useCloudFleetState();
  const fleetKey = cloud.accountLoading ? null : (cloud.userId ?? SIGNED_OUT_KEY);
  const list = useResource(fleetCache, fleetKey, { refreshMs: REFRESH_MS });
  const fleet = resourceValue(list);
  const machines =
    fleet?.environments.filter(
      (entry) => !entry.isSelf && entry.environment.id !== fleet.selfEnvironmentId,
    ) ?? [];
  const sshConnecting = machines.some(
    ({ connection, environment }) =>
      connection.kind === "connecting" && isSshEnvironmentId(environment.id),
  );
  useEffect(() => {
    if (fleetKey === null || !sshConnecting) return;
    return pollWhileVisible(
      () => fleetCache.refresh(fleetKey),
      CONNECTING_REFRESH_MS,
      () => fleetCache.refreshIfStale(fleetKey, CONNECTING_REFRESH_MS),
    );
  }, [fleetKey, sshConnecting]);
  const selfId = fleet?.selfEnvironmentId ?? null;
  const remoteBinding = (item: { environmentId: string | null }) =>
    item.environmentId !== null && item.environmentId !== selfId;
  const hasMultipleEnvironments =
    machines.length > 0 ||
    cloud.cloudAgents.some(remoteBinding) ||
    cloud.cloudThreads.some(remoteBinding);
  const [remotes, setRemotes] = useState<Controllers>(() => new Map());
  const wanted = machines.filter((machine) =>
    wantsRemoteWorkspace(machine, remotes.has(machine.environment.id)),
  );
  if (
    remotes.size !== wanted.length ||
    wanted.some(({ environment }) => !remotes.has(environment.id))
  ) {
    setRemotes(
      new Map(
        wanted.map(({ environment }) => [
          environment.id,
          remotes.get(environment.id) ??
            createWorkspaceController({
              kind: "remote",
              environmentId: environment.id,
              environmentName: environment.name,
            }),
        ]),
      ),
    );
  }

  const loading = fleetKey === null || list.kind === "loading" || list.kind === "idle";
  const error = list.kind === "failed" ? list.error : null;
  const refreshFleet = () => {
    if (fleetKey !== null) {
      nextFleetFresh = true;
      fleetCache.invalidate(fleetKey);
      fleetCache.refresh(fleetKey);
    }
    cloud.refreshCloudFleet();
  };

  return (
    <FleetContext
      value={{
        cloud,
        hasMultipleEnvironments,
        machines,
        local,
        remotes,
        loading,
        error,
        selfId,
        refreshFleet,
      }}
    >
      {[...remotes].map(([id, controller]) => (
        <Connection key={id} controller={controller} />
      ))}
      {children}
    </FleetContext>
  );
}

export const hasTransportRoute = ({ connection, environment }: FleetEnvironment) =>
  connection.kind === "connected" ||
  connection.kind === "connecting" ||
  environment.relayConnected === true ||
  (typeof environment.reachability === "string" && environment.reachability.length > 0);

export const isReachable = ({ connection, environment }: FleetEnvironment) =>
  connection.kind === "connected" ||
  (connection.kind !== "unavailable" && environment.status === "online");

export const wantsRemoteWorkspace = (machine: FleetEnvironment, attached: boolean) =>
  (attached && machine.connection.kind === "connecting") ||
  (hasTransportRoute(machine) && (isReachable(machine) || machine.environment.status === "online"));

export type EnvironmentConnectionState = "online" | "connecting" | "idle" | "offline";

export const environmentConnectionState = (
  machine: FleetEnvironment | undefined,
): EnvironmentConnectionState => {
  if (machine === undefined) return "offline";
  if (machine.connection.kind === "connecting") return "connecting";
  if (machine.environment.status === "idle") return "idle";
  return isReachable(machine) ? "online" : "offline";
};

export const ROUTE_LABELS = {
  direct: "Direct",
  relay: "Relay",
  ssh: "SSH",
} as const satisfies Record<Extract<EnvironmentConnection, { kind: "connected" }>["route"], string>;

export const ON_DEMAND_LABEL = "Connects when used";

export const connectionLabel = (machine: FleetEnvironment) => {
  const { connection } = machine;
  if (connection.kind === "connected") return ROUTE_LABELS[connection.route];
  if (connection.kind === "connecting") return "Connecting";
  if (machine.environment.status === "idle") return ON_DEMAND_LABEL;
  return isReachable(machine) ? "Online" : "Offline";
};
