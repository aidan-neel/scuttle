import { Popover } from "@base-ui/react/popover";
import { Servers as ServersIcon } from "@mynaui/icons-react";
import type { ProjectId } from "@scuttle/shared/ids";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import { DevServersSection } from "./DevServersSection.tsx";
import {
  activeCount,
  type DevServerScope,
  type DevServersState,
  serversForProject,
} from "./devServerState.ts";
import { refreshDevServersIfStale, useDevServers } from "./devServerStore.ts";
import { TunnelsSection } from "./TunnelsSection.tsx";

const POPUP_CLASS = cn(
  POPUP_SURFACE_CLASS,
  "max-h-[min(32rem,var(--available-height))] w-[min(21.5rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain p-1.5",
);

const countActive = (state: DevServersState, projectId: ProjectId) =>
  state.kind === "ready"
    ? activeCount(serversForProject(state.servers, projectId), state.tunnels)
    : 0;

export function DevServersPopover(scope: DevServerScope) {
  const state = useDevServers();
  const count = countActive(state, scope.projectId);

  return (
    <Popover.Root
      onOpenChange={(open) => {
        if (open) refreshDevServersIfStale();
      }}
    >
      <Tooltip content="Dev servers">
        <Popover.Trigger
          aria-label={count > 0 ? `Dev servers, ${count} active` : "Dev servers"}
          className={buttonClass(
            "ghost",
            "icon",
            "data-popup-open:bg-(--wash) data-popup-open:text-fg",
          )}
        >
          <Icon icon={ServersIcon} />
          {count > 0 && (
            <span
              aria-hidden
              className="absolute top-0 right-0 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-success px-0.75 text-[0.5625rem] leading-none font-semibold text-canvas tabular-nums"
            >
              {count}
            </span>
          )}
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="end" className="z-50 outline-none">
          <Popover.Popup aria-label="Dev servers" className={POPUP_CLASS}>
            <PopoverContent state={state} scope={scope} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function PopoverContent({
  state,
  scope,
}: {
  readonly state: DevServersState;
  readonly scope: DevServerScope;
}) {
  switch (state.kind) {
    case "loading":
      return <p className="px-2 py-1.5 text-label text-fg-muted">Loading dev servers…</p>;
    case "error":
      return (
        <p role="alert" className="px-2 py-1.5 text-label text-danger">
          {state.message}
        </p>
      );
    case "ready":
      return (
        <>
          <DevServersSection
            servers={serversForProject(state.servers, scope.projectId)}
            scope={scope}
          />
          <div className="mx-2 my-1.5 h-px bg-line" />
          <TunnelsSection tunnels={state.tunnels} />
        </>
      );
  }
}
