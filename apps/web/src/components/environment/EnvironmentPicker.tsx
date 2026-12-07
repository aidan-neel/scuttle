import { Menu } from "@base-ui/react/menu";
import {
  Link as LinkIcon,
  Monitor as MonitorIcon,
  Servers as ServersIcon,
} from "@mynaui/icons-react";
import type { EnvironmentBinding, LinkedEnvironment } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { environmentPlatform } from "@/components/settings/cloudFormat.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MenuGroup,
  MenuPopup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { bindingLabel, isSelfEnvironment, remoteEnvironments } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { PillChevron, PillLabel, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";
import { type LinkedEnvironments, linkedList, linkSettingsSection } from "./linkedEnvironments.ts";

const LOCAL_VALUE = "";

const linkHint = (
  state: LinkedEnvironments,
  remote: ReadonlyArray<LinkedEnvironment>,
): string | null => {
  if (state.kind === "signed-out") return "Sign in to Scuttle Connect to add a machine";
  if (state.kind === "ready" && remote.length === 0) return "Link a machine in Settings";
  if (state.kind === "error") return state.message;

  return null;
};

function EnvironmentOption({ environment }: { readonly environment: LinkedEnvironment }) {
  return (
    <>
      <span className="grid size-[0.9375rem] shrink-0 place-items-center">
        <EnvironmentStatusDot status={environment.status} />
      </span>
      <span className="min-w-0 flex-1 truncate leading-[1.125rem]">{environment.name}</span>
      <span className="shrink-0 pl-3 text-meta text-fg-faint">
        {environmentPlatform(environment)}
        {environment.status === "offline" ? (
          " · Offline"
        ) : (
          <span className="sr-only"> · Online</span>
        )}
      </span>
    </>
  );
}

export function EnvironmentPicker({
  value,
  onValueChange,
  linked,
  onOpenSettings,
  variant = "field",
  side = "bottom",
  className,
}: {
  readonly value: EnvironmentBinding | null;
  readonly onValueChange: (value: EnvironmentBinding | null) => void;
  readonly linked: LinkedEnvironments;
  /** Closes the dialog that holds the picker before Settings opens. */
  readonly onOpenSettings: () => void;
  readonly variant?: "field" | "ghost";
  readonly side?: "top" | "bottom";
  readonly className?: string;
}) {
  const navigate = useNavigate();
  const machine = useLocalMachine();
  const environments = remoteEnvironments(machine, linkedList(linked));
  const local = value === null || isSelfEnvironment(machine, value.id);
  const selected = environments.find((environment) => environment.id === value?.id);
  const label = bindingLabel(machine, value);
  const LocalIcon = machine.viewerIsHere ? MonitorIcon : ServersIcon;
  const hint = linkHint(linked, environments);

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Environment: ${label}`}
        className={pillTriggerClass(className, variant)}
      >
        {local ? (
          <Icon icon={LocalIcon} />
        ) : (
          <span className="grid size-[0.9375rem] shrink-0 place-items-center">
            <EnvironmentStatusDot status={selected?.status ?? "offline"} />
          </span>
        )}
        <PillLabel>{label}</PillLabel>
        <PillChevron />
      </Menu.Trigger>
      <MenuPopup
        label="Environment"
        side={side}
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)]"
      >
        <Menu.RadioGroup
          value={local ? LOCAL_VALUE : (value?.id ?? LOCAL_VALUE)}
          onValueChange={(next: unknown) => {
            const picked = environments.find((environment) => environment.id === next);
            onValueChange(picked === undefined ? null : { id: picked.id, name: picked.name });
          }}
        >
          <MenuRadioItem value={LOCAL_VALUE}>
            <Icon icon={LocalIcon} className="text-fg-muted" />
            <span className="min-w-0 flex-1 truncate leading-[1.125rem]">{machine.label}</span>
            {machine.detail !== null && (
              <span className="shrink-0 pl-3 text-meta text-fg-faint">{machine.detail}</span>
            )}
          </MenuRadioItem>
          {environments.length > 0 && (
            <>
              <MenuSeparator />
              <MenuGroup label="Linked machines">
                {environments.map((environment) => (
                  <MenuRadioItem key={environment.id} value={environment.id}>
                    <EnvironmentOption environment={environment} />
                  </MenuRadioItem>
                ))}
              </MenuGroup>
            </>
          )}
        </Menu.RadioGroup>
        {linked.kind === "loading" && (
          <p className="px-2 pt-1.5 pb-1 text-meta text-fg-faint">Checking linked machines…</p>
        )}
        {hint !== null && (
          <>
            <MenuSeparator />
            <Menu.Item
              className={MENU_ITEM_CLASS}
              onClick={() => {
                onOpenSettings();
                void navigate({
                  to: "/settings/$section",
                  params: { section: linkSettingsSection(linked) },
                });
              }}
            >
              <Icon icon={LinkIcon} className="text-fg-muted" />
              <span className="min-w-0 flex-1 truncate">{hint}</span>
            </Menu.Item>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
