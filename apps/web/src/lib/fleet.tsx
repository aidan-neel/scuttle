import { resourceValue } from "@scuttle/client-runtime";
import {
  FleetEnvironmentList,
  type FleetEnvironment,
  type EnvironmentId,
} from "@scuttle/contracts";
import { useParams, useRouterState } from "@tanstack/react-router";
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
import { createResourceCache, useResource } from "./resourceCache.ts";
import { useCloudFleetState } from "./useCloudFleetState.ts";
import { createWorkspaceController, type WorkspaceController } from "./workspaceController.ts";

const decodeFleet = Schema.decodeUnknownSync(FleetEnvironmentList);
const fleetCache = createResourceCache<FleetEnvironmentList>({
  fetch: async () => {
    const base = await resolveDesktopServerUrl();
    const response = await fetch(`${base ?? ""}/api/environments`);
    if (!response.ok) throw new Error("Couldn’t load linked machines.");
    return decodeFleet(await response.json());
  },
  describeError: () => "Couldn’t load linked machines. Check your connection and try again.",
});

type Controllers = ReadonlyMap<string, WorkspaceController>;
interface Fleet {
  readonly cloud: ReturnType<typeof useCloudFleetState> | null;
  readonly canFilter: boolean;
  readonly machines: readonly FleetEnvironment[];
  readonly selfId: EnvironmentId | null;
  readonly local: WorkspaceController | null;
  readonly remotes: Controllers;
  readonly current: FleetEnvironment | undefined;
  readonly all: boolean;
  readonly setAll: (all: boolean) => void;
  readonly loading: boolean;
  readonly error: string | null;
}

const FleetContext = createContext<Fleet>({
  cloud: null,
  canFilter: false,
  machines: [],
  selfId: null,
  local: null,
  remotes: new Map(),
  current: undefined,
  all: false,
  setAll: () => {},
  loading: false,
  error: null,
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
  const list = useResource(fleetCache, cloud.userId, { refreshMs: 30000 });
  const fleet = resourceValue(list);
  const machines =
    fleet?.environments.filter(
      (entry) => !entry.isSelf && entry.environment.id !== fleet.selfEnvironmentId,
    ) ?? [];
  const { environmentId, agentId, threadId } = useParams({ strict: false });
  const cloudRoute = useRouterState({ select: (s) => s.location.pathname.startsWith("/cloud/") });
  const record =
    cloudRoute &&
    (agentId
      ? cloud.cloudAgents.find((a) => a.id === agentId)
      : cloud.cloudThreads.find((t) => t.id === threadId));
  const selected = record ? record.environmentId : environmentId;
  const current = machines.find((entry) => entry.environment.id === selected);
  const selfId = fleet?.selfEnvironmentId ?? null;
  const remoteBinding = (item: { environmentId: string | null }) =>
    item.environmentId !== null && item.environmentId !== selfId;
  const canFilter =
    machines.length > 0 ||
    cloud.cloudAgents.some(remoteBinding) ||
    cloud.cloudThreads.some(remoteBinding);
  const [showAll, setAll] = useState(false);
  const all = canFilter && (showAll || (!!record && remoteBinding(record) && !current));
  const [remotes, setRemotes] = useState<Controllers>(() => new Map());
  const wanted = machines.filter(
    (machine) =>
      (all || machine === current) &&
      (isReachable(machine) || machine.environment.status === "online"),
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

  const loading =
    cloud.accountLoading ||
    (cloud.userId !== null && (list.kind === "loading" || list.kind === "idle"));
  const error = list.kind === "failed" ? list.error : null;

  return (
    <FleetContext
      value={{
        cloud,
        canFilter,
        machines,
        local,
        remotes,
        current,
        all,
        setAll,
        loading,
        error,
        selfId,
      }}
    >
      {[...remotes].map(([id, controller]) => (
        <Connection key={id} controller={controller} />
      ))}
      {children}
    </FleetContext>
  );
}

export const isReachable = ({ connection, environment }: FleetEnvironment) =>
  connection.kind === "connected" ||
  (connection.kind !== "unavailable" && environment.status === "online");

export const connectionLabel = (machine: FleetEnvironment) => {
  const { connection } = machine;
  if (connection.kind === "connected") return connection.route === "direct" ? "Direct" : "Relay";
  if (connection.kind === "connecting") return "Connecting";
  return isReachable(machine) ? "Online" : "Offline";
};
