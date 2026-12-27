import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import {
  Check as CheckIcon,
  Monitor as MonitorIcon,
  Servers as ServersIcon,
} from "@mynaui/icons-react";
import type { EnvironmentId, LinkedEnvironment } from "@scuttle/contracts";
import { relativeAgo } from "@/components/settings/cloudFormat.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { ON_DEMAND_LABEL } from "@/lib/fleet.tsx";
import { type LocalMachine, remoteEnvironments } from "@/lib/localMachine.ts";
import { useServerOnline } from "@/lib/serverLink.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";

export const LOCAL_TARGET = "local";

export type TargetKey = typeof LOCAL_TARGET | EnvironmentId;

export interface MoveDestination {
  readonly key: TargetKey;
  readonly name: string;
  readonly hint: string | undefined;
  readonly online: boolean;
  readonly onDemand?: boolean;
  readonly offlineSince: string | null;
}

const destinationRank = (destination: MoveDestination) =>
  !destination.online ? 0 : destination.onDemand ? 1 : 2;

/** Every machine the conversation can move to, reachable ones first. */
export const moveDestinations = (
  machine: LocalMachine,
  localOnline: boolean,
  environments: ReadonlyArray<LinkedEnvironment>,
  currentId: string | null,
): ReadonlyArray<MoveDestination> => {
  const remote = remoteEnvironments(machine, environments)
    .filter((environment) => environment.id !== currentId)
    .map((environment) => ({
      key: environment.id,
      name: environment.name,
      hint: environment.hostname,
      online: environment.status !== "offline",
      onDemand: environment.status === "idle",
      offlineSince: environment.lastSeenAt,
    }));
  const here = {
    key: LOCAL_TARGET,
    name: machine.label,
    hint: machine.detail ?? undefined,
    online: localOnline,
    offlineSince: null,
  } as const;
  const all: ReadonlyArray<MoveDestination> = currentId === null ? remote : [here, ...remote];

  return all.toSorted((a, b) => destinationRank(b) - destinationRank(a));
};

/** The machine to start on when only one can take the move. */
export const onlyReachable = (destinations: ReadonlyArray<MoveDestination>): TargetKey | null => {
  const online = destinations.filter((destination) => destination.online);

  return online.length === 1 ? (online[0]?.key ?? null) : null;
};

const ROW_CLASS = [
  "group/target flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-row px-3 text-left outline-none",
  "transition-[background-color,box-shadow] duration-(--dur-hover) ease-hover",
  "hover:bg-(--wash) focus-visible:shadow-focus",
  "data-[checked]:shadow-raised data-[checked]:[background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))]",
  "data-[checked]:focus-visible:shadow-[var(--shadow-focus),var(--shadow-raised)]",
  "data-[disabled]:cursor-default data-[disabled]:hover:bg-transparent",
].join(" ");

function TargetRow({
  destination,
  icon,
  locked,
}: {
  readonly destination: MoveDestination;
  readonly icon: typeof ServersIcon;
  readonly locked: boolean;
}) {
  const { key, name, hint, online, onDemand, offlineSince } = destination;
  const ago = relativeAgo(offlineSince);

  return (
    <Radio.Root disabled={!online || locked} value={key} title={hint} className={ROW_CLASS}>
      <Icon icon={icon} className={online ? "size-4 text-fg-muted" : "size-4 text-fg-faint"} />
      <span className={`min-w-0 flex-1 truncate text-body ${online ? "text-fg" : "text-fg-muted"}`}>
        {name}
      </span>
      {online ? (
        <>
          {onDemand && <span className="shrink-0 text-label text-fg-muted">{ON_DEMAND_LABEL}</span>}
          <Icon
            icon={CheckIcon}
            className="size-4 text-fg opacity-0 group-data-[checked]/target:opacity-100"
          />
        </>
      ) : (
        <span className="shrink-0 text-label text-fg-muted">
          {ago === null ? "Offline" : `Offline, seen ${ago}`}
        </span>
      )}
    </Radio.Root>
  );
}

export function EnvironmentTargetList({
  value,
  onValueChange,
  destinations,
  disabled = false,
}: {
  readonly value: TargetKey | null;
  readonly onValueChange: (value: TargetKey) => void;
  readonly destinations: ReadonlyArray<MoveDestination>;
  readonly disabled?: boolean;
}) {
  const machine = useLocalMachine();
  if (destinations.length === 0) return null;

  return (
    <RadioGroup
      aria-label="Machine"
      value={value}
      onValueChange={(next) => {
        const picked = destinations.find((destination) => destination.key === next);
        if (picked !== undefined) onValueChange(picked.key);
      }}
      className="flex flex-col gap-0.5"
    >
      {destinations.map((destination) => (
        <TargetRow
          key={destination.key}
          destination={destination}
          locked={disabled}
          icon={
            destination.key === LOCAL_TARGET && machine.viewerIsHere ? MonitorIcon : ServersIcon
          }
        />
      ))}
    </RadioGroup>
  );
}

/** The list of machines, or why there is none, with the app's own online state applied. */
export const useMoveDestinations = (
  environments: ReadonlyArray<LinkedEnvironment>,
  currentId: string | null,
) => moveDestinations(useLocalMachine(), useServerOnline(), environments, currentId);
