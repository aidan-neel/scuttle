import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Monitor as MonitorIcon, Servers as ServersIcon } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import type { EnvironmentId, LinkedEnvironment } from "@scuttle/contracts";
import { environmentPlatform, relativeAgo } from "@/components/settings/cloudFormat.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { type LocalMachine, remoteEnvironments } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { useFleet, isReachable, ROUTE_LABELS } from "@/lib/fleet.tsx";
import { useServerOnline } from "@/lib/serverLink.ts";
import { cn } from "@/lib/utils";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";

export const LOCAL_TARGET = "local";

export type TargetKey = typeof LOCAL_TARGET | EnvironmentId;

export type MoveDestination =
  | { readonly kind: "local"; readonly key: typeof LOCAL_TARGET }
  | {
      readonly kind: "remote";
      readonly key: EnvironmentId;
      readonly environment: LinkedEnvironment;
    };

export const moveDestinations = (
  machine: LocalMachine,
  environments: ReadonlyArray<LinkedEnvironment>,
  currentId?: string | null,
): ReadonlyArray<MoveDestination> => {
  const remote = remoteEnvironments(machine, environments)
    .filter((environment) => environment.id !== currentId)
    .toSorted((a, b) => Number(b.status === "online") - Number(a.status === "online"))
    .map((environment): MoveDestination => ({ kind: "remote", key: environment.id, environment }));

  return currentId === null ? remote : [{ kind: "local", key: LOCAL_TARGET }, ...remote];
};

export const offlineLabel = (lastSeenAt: string | null) => {
  const ago = relativeAgo(lastSeenAt);

  return ago === null ? "Offline" : `Offline · ${ago}`;
};

export function LocalMachineIcon({ machine }: { readonly machine: LocalMachine }) {
  return <Icon icon={machine.viewerIsHere ? MonitorIcon : ServersIcon} className="size-4" />;
}

const ROW_CLASS = [
  "flex h-12 w-full cursor-pointer items-center gap-3 rounded-row px-3 text-left outline-none",
  "transition-[background-color,box-shadow] duration-(--dur-hover) ease-hover",
  "hover:bg-(--wash) focus-visible:shadow-focus",
  "data-[checked]:shadow-raised data-[checked]:[background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))]",
  "data-[checked]:focus-visible:shadow-[var(--shadow-focus),var(--shadow-raised)]",
  "data-[disabled]:cursor-default data-[disabled]:hover:bg-transparent",
].join(" ");

function StatusPill({ ready, label }: { readonly ready: boolean; readonly label: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-36 shrink-0 items-center gap-1.5 rounded-chip px-1.5 text-meta",
        ready
          ? "bg-(--wash) text-fg-secondary"
          : "text-fg-muted shadow-[inset_0_0_0_1px_var(--color-dialog-line)]",
      )}
    >
      <span
        aria-hidden
        className={cn("size-1.5 shrink-0 rounded-full", ready ? "bg-success" : "bg-fg-faint")}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

function TargetRow({
  value,
  name,
  detail,
  status,
  marker,
  disabled = false,
}: {
  readonly value: TargetKey;
  readonly name: string;
  readonly detail: string;
  readonly status: ReactNode;
  readonly marker: ReactNode;
  readonly disabled?: boolean;
}) {
  return (
    <Radio.Root disabled={disabled} value={value} className={ROW_CLASS}>
      <span className="grid size-4 shrink-0 place-items-center text-fg-muted">{marker}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body leading-5 font-medium text-fg">{name}</span>
        <span className="truncate text-meta text-fg-muted">{detail}</span>
      </span>
      {status}
    </Radio.Root>
  );
}

export function EnvironmentTargetList({
  value,
  onValueChange,
  currentId,
  environments,
  disabled = false,
}: {
  readonly value: TargetKey | null;
  readonly onValueChange: (value: TargetKey) => void;
  readonly currentId?: string | null;
  readonly environments: ReadonlyArray<LinkedEnvironment>;
  readonly disabled?: boolean;
}) {
  const machine = useLocalMachine();
  const { machines } = useFleet();
  const localOnline = useServerOnline();
  const statusFor = (environment: LinkedEnvironment) => {
    const machine = machines.find((m) => m.environment.id === environment.id);
    const online = machine ? isReachable(machine) : environment.status === "online";
    if (!online) return offlineLabel(environment.lastSeenAt);
    return ROUTE_LABELS[
      machine?.connection.kind === "connected" ? machine.connection.route : "relay"
    ];
  };
  const destinations = moveDestinations(machine, environments, currentId);
  const localFallback = machine.viewerIsHere ? "Runs on this machine" : "Runs with this Scuttle";
  if (destinations.length === 0) return null;

  return (
    <RadioGroup
      aria-label="Destination"
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const picked = destinations.find((destination) => destination.key === next);
        if (picked !== undefined) onValueChange(picked.key);
      }}
      className="flex flex-col gap-0.5 rounded-canvas bg-fg/[0.025] p-1 shadow-[inset_0_0_0_1px_var(--color-dialog-line)]"
    >
      {destinations.map((destination) =>
        destination.kind === "local" ? (
          <TargetRow
            key={destination.key}
            value={destination.key}
            name={machine.label}
            detail={machine.detail ?? localFallback}
            disabled={!localOnline}
            status={<StatusPill ready={localOnline} label={localOnline ? "Ready" : "Offline"} />}
            marker={<LocalMachineIcon machine={machine} />}
          />
        ) : (
          <TargetRow
            key={destination.key}
            value={destination.key}
            name={destination.environment.name}
            detail={`${environmentPlatform(destination.environment)} · ${destination.environment.hostname}`}
            disabled={destination.environment.status !== "online"}
            status={
              destination.environment.status === "online" ? (
                <StatusPill ready label={statusFor(destination.environment)} />
              ) : (
                <StatusPill
                  ready={false}
                  label={offlineLabel(destination.environment.lastSeenAt)}
                />
              )
            }
            marker={
              <EnvironmentStatusDot status={destination.environment.status} className="size-2" />
            }
          />
        ),
      )}
    </RadioGroup>
  );
}
