import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Monitor as MonitorIcon, Servers as ServersIcon } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import type { EnvironmentId, LinkedEnvironment } from "@scuttle/contracts";
import { environmentPlatform, lastSeenLabel } from "@/components/settings/cloudFormat.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { remoteEnvironments } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { cn } from "@/lib/utils";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";

export const LOCAL_TARGET = "local";

export type TargetKey = typeof LOCAL_TARGET | EnvironmentId;

const ROW_CLASS =
  "group flex h-11 w-full cursor-pointer items-center gap-3 rounded-row px-3 text-left outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-focus data-[checked]:bg-selected data-[disabled]:cursor-default data-[disabled]:hover:bg-transparent";

function TargetRow({
  value,
  current,
  name,
  detail,
  status,
  marker,
}: {
  readonly value: TargetKey;
  readonly current: boolean;
  readonly name: string;
  readonly detail: string;
  readonly status: string;
  readonly marker: ReactNode;
}) {
  return (
    <Radio.Root value={value} disabled={current} className={ROW_CLASS}>
      <span className="grid size-4 shrink-0 place-items-center text-fg-muted">{marker}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "truncate text-body leading-5 font-medium",
            current ? "text-fg-muted" : "text-fg",
          )}
        >
          {name}
        </span>
        <span className="truncate text-meta text-fg-muted">{detail}</span>
      </span>
      <span className="shrink-0 text-meta text-fg-muted">{current ? "Current" : status}</span>
      <span
        aria-hidden
        className="grid size-4 shrink-0 place-items-center rounded-full shadow-[inset_0_0_0_1.5px_var(--color-edge-strong)] group-data-[checked]:shadow-[inset_0_0_0_4.5px_var(--color-fg)] group-data-[disabled]:opacity-0 transition-shadow duration-150"
      />
    </Radio.Root>
  );
}

export function EnvironmentTargetList({
  value,
  onValueChange,
  currentId,
  environments,
}: {
  readonly value: TargetKey | null;
  readonly onValueChange: (value: TargetKey) => void;
  readonly currentId: EnvironmentId | null;
  readonly environments: ReadonlyArray<LinkedEnvironment>;
}) {
  const machine = useLocalMachine();
  const remote = remoteEnvironments(machine, environments);
  const localFallback = machine.viewerIsHere ? "Runs on this machine" : "Runs with this Scuttle";

  return (
    <RadioGroup
      aria-label="Target environment"
      value={value}
      onValueChange={(next) => {
        const picked =
          next === LOCAL_TARGET ? LOCAL_TARGET : remote.find((env) => env.id === next)?.id;
        if (picked !== undefined) onValueChange(picked);
      }}
      className="flex flex-col gap-px"
    >
      <TargetRow
        value={LOCAL_TARGET}
        current={currentId === null}
        name={machine.label}
        detail={machine.detail ?? localFallback}
        status=""
        marker={<Icon icon={machine.viewerIsHere ? MonitorIcon : ServersIcon} className="size-4" />}
      />
      {remote.map((environment) => (
        <TargetRow
          key={environment.id}
          value={environment.id}
          current={currentId === environment.id}
          name={environment.name}
          detail={`${environmentPlatform(environment)} · ${environment.hostname}`}
          status={
            environment.status === "online" ? "Online" : lastSeenLabel(environment.lastSeenAt)
          }
          marker={<EnvironmentStatusDot status={environment.status} className="size-2" />}
        />
      ))}
    </RadioGroup>
  );
}
