import { Combobox } from "@base-ui/react/combobox";
import { Check as CheckIcon, Search as SearchIcon } from "@mynaui/icons-react";
import { resourceValue } from "@scuttle/client-runtime";
import type { SshConfigHost } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { PillChevron, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { useSshConfigHosts } from "@/lib/sshEnvironments.ts";

/** Suggests the hosts in the SSH config. Shows nothing when there are none, or it can't be read. */
export function SshConfigHostPicker({
  target,
  disabled,
  onPick,
}: {
  readonly target: string;
  readonly disabled: boolean;
  readonly onPick: (alias: string) => void;
}) {
  const hosts = resourceValue(useSshConfigHosts())?.hosts ?? [];
  if (hosts.length === 0) return null;
  const picked = hosts.find(({ alias }) => alias === target) ?? null;

  return (
    <Combobox.Root
      items={hosts}
      value={picked}
      disabled={disabled}
      autoHighlight
      itemToStringLabel={({ alias, address }: SshConfigHost) => `${alias} ${address}`}
      isItemEqualToValue={(a: SshConfigHost, b: SshConfigHost) => a.alias === b.alias}
      onValueChange={(next: SshConfigHost | null) => {
        if (next !== null) onPick(next.alias);
      }}
    >
      <Combobox.Trigger
        aria-label={`Host from your SSH config: ${picked?.alias ?? "none chosen"}`}
        className={pillTriggerClass("flex h-8 w-full px-2.5")}
      >
        <span className="min-w-0 flex-1 truncate text-left">
          {picked?.alias ?? "Choose from your SSH config"}
        </span>
        <span className="text-meta text-fg-muted tabular-nums">
          {hosts.length === 1 ? "1 host" : `${hosts.length} hosts`}
        </span>
        <PillChevron />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          side="bottom"
          align="start"
          sideOffset={4}
          className="z-50 outline-none"
        >
          <Combobox.Popup
            aria-label="Hosts in your SSH config"
            className="flex max-h-[min(20rem,var(--available-height))] w-(--anchor-width) origin-(--transform-origin) flex-col rounded-card bg-menu shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:-translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0"
          >
            <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-edge px-2.5 text-fg-muted">
              <Icon icon={SearchIcon} className="size-[0.9375rem]" />
              <Combobox.Input
                placeholder="Search by name or address"
                className="h-full min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-muted"
              />
            </div>
            <Combobox.Empty>
              <div className="px-2.5 py-2.5 text-label text-fg-muted">No matching hosts</div>
            </Combobox.Empty>
            <Combobox.List className="min-h-0 flex-1 scroll-py-1 overflow-y-auto overscroll-contain p-1 empty:hidden">
              {(host: SshConfigHost) => (
                <Combobox.Item
                  key={host.alias}
                  value={host}
                  className="flex h-7 cursor-pointer items-center gap-2 rounded-chip px-2 text-fg-secondary outline-none select-none data-highlighted:bg-(--wash) data-highlighted:text-fg data-selected:text-fg"
                >
                  <span className="min-w-0 flex-1 truncate text-label">{host.alias}</span>
                  {host.address !== host.alias && (
                    <span className="max-w-3/5 min-w-0 truncate font-mono text-meta text-fg-muted">
                      {host.address}
                    </span>
                  )}
                  <span className="flex size-3.5 shrink-0">
                    <Combobox.ItemIndicator className="flex text-fg">
                      <Icon icon={CheckIcon} className="size-[0.9375rem]" />
                    </Combobox.ItemIndicator>
                  </span>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
