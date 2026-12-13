import { Menu } from "@base-ui/react/menu";
import { Check as CheckIcon, Mobile as MobileIcon } from "@mynaui/icons-react";
import type { DeviceSummary } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuGroup, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { PillChevron, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";

export interface HostGroup {
  readonly hostId: string;
  readonly label: string;
  readonly devices: ReadonlyArray<DeviceSummary>;
}

/** Devices grouped by the machine that runs them, booted devices first. */
export const groupByHost = (devices: ReadonlyArray<DeviceSummary>): ReadonlyArray<HostGroup> => {
  const groups = new Map<string, HostGroup>();
  for (const device of devices) {
    const group = groups.get(device.hostId) ?? {
      hostId: device.hostId,
      label: device.hostLabel,
      devices: [],
    };
    groups.set(device.hostId, { ...group, devices: [...group.devices, device] });
  }

  return [...groups.values()].map((group) => ({
    ...group,
    devices: group.devices.toSorted(
      (a, b) => Number(b.booted) - Number(a.booted) || a.name.localeCompare(b.name),
    ),
  }));
};

export const versionLabel = (device: DeviceSummary) =>
  /^(ios|android)\b/i.test(device.version)
    ? device.version
    : `${device.platform === "ios" ? "iOS" : "Android"} ${device.version}`;

interface DevicePickerProps {
  readonly devices: ReadonlyArray<DeviceSummary>;
  readonly selected: DeviceSummary | null;
  readonly onSelect: (device: DeviceSummary) => void;
}

export function DevicePicker({ devices, selected, onSelect }: DevicePickerProps) {
  const groups = groupByHost(devices);

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Device: ${selected?.name ?? "none"}`}
        className={pillTriggerClass("min-w-0 max-w-64")}
      >
        <Icon icon={MobileIcon} className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate font-medium text-fg">
          {selected?.name ?? "Choose a device"}
        </span>
        {selected !== null && (
          <span className="shrink-0 text-fg-muted">{versionLabel(selected)}</span>
        )}
        <PillChevron />
      </Menu.Trigger>
      <MenuPopup label="Devices" className="w-72">
        {groups.map((group, index) => (
          <div key={group.hostId}>
            {index > 0 && <MenuSeparator />}
            <MenuGroup label={group.label}>
              {group.devices.map((device) => {
                const current = selected?.hostId === device.hostId && selected.id === device.id;
                return (
                  <Menu.Item
                    key={device.id}
                    className={cn(MENU_ITEM_CLASS, "h-8")}
                    onClick={() => onSelect(device)}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        device.booted ? "bg-success" : "bg-fg-faint/60",
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate text-fg">{device.name}</span>
                    <span className="shrink-0 text-meta text-fg-muted">
                      {device.booted ? "Booted" : versionLabel(device)}
                    </span>
                    <Icon
                      icon={CheckIcon}
                      className={cn("size-3.5 shrink-0", current ? "text-fg" : "invisible")}
                    />
                  </Menu.Item>
                );
              })}
            </MenuGroup>
          </div>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
