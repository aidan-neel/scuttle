import { Popover } from "@base-ui/react/popover";
import { Plus as PlusIcon, Servers as ServersIcon } from "@mynaui/icons-react";
import type { DevServerSnapshot, TunnelSnapshot } from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import { type ReactNode, useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { activeCount, serversForProject } from "./devServerState.ts";
import { refreshDevServersIfStale, useDevServers } from "./devServerStore.ts";
import { DevServerRow } from "./DevServerRow.tsx";
import { OpenTunnelForm, StartDevServerForm } from "./DevServerForms.tsx";
import { TunnelRow } from "./TunnelRow.tsx";

const POPUP_CLASS =
  "flex max-h-[min(32rem,var(--available-height))] w-[min(26rem,calc(100vw-1.5rem))] origin-(--transform-origin) flex-col overflow-y-auto overscroll-contain rounded-canvas bg-menu p-2 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:-translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

const EMPTY: ReadonlyArray<never> = [];

interface DevServersPopoverProps {
  readonly projectId: ProjectId;
  readonly threadId?: ThreadId | undefined;
  readonly cwd: string;
}

export function DevServersPopover({ projectId, threadId, cwd }: DevServersPopoverProps) {
  const state = useDevServers();
  const ready = state.kind === "ready";
  const servers = ready ? serversForProject(state.servers, projectId) : EMPTY;
  const tunnels = ready ? state.tunnels : EMPTY;
  const count = activeCount(servers, tunnels);
  const label = count > 0 ? `Dev servers, ${count} active` : "Dev servers";

  return (
    <Popover.Root
      onOpenChange={(open) => {
        if (open) refreshDevServersIfStale();
      }}
    >
      <Tooltip content="Dev servers">
        <Popover.Trigger
          aria-label={label}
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
            {state.kind === "loading" && <Muted>Loading dev servers…</Muted>}
            {state.kind === "error" && (
              <p role="alert" className="px-1.5 py-1 text-meta text-danger">
                {state.message}
              </p>
            )}
            {ready && (
              <DevServersPanel
                servers={servers}
                tunnels={tunnels}
                projectId={projectId}
                threadId={threadId}
                cwd={cwd}
              />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

type OpenForm = "start" | "tunnel" | null;

interface PanelProps extends DevServersPopoverProps {
  readonly servers: ReadonlyArray<DevServerSnapshot>;
  readonly tunnels: ReadonlyArray<TunnelSnapshot>;
}

function DevServersPanel({ servers, tunnels, projectId, threadId, cwd }: PanelProps) {
  const [form, setForm] = useState<OpenForm>(null);
  const closeForm = () => setForm(null);
  const toggle = (next: OpenForm) => setForm((current) => (current === next ? null : next));

  return (
    <>
      <Section title="Dev servers">
        {servers.length === 0 ? (
          <Muted>No dev servers running</Muted>
        ) : (
          <ul className="flex flex-col">
            {servers.map((server) => (
              <DevServerRow key={server.id} server={server} />
            ))}
          </ul>
        )}
        <Disclosure
          label="Start dev server"
          open={form === "start"}
          onToggle={() => toggle("start")}
        />
        {form === "start" && (
          <StartDevServerForm
            projectId={projectId}
            threadId={threadId}
            defaultCwd={cwd}
            onDone={closeForm}
          />
        )}
      </Section>
      <div className="mx-1.5 my-2 h-px shrink-0 bg-line" />
      <Section title="Tunnels">
        {tunnels.length === 0 ? (
          <Muted>No tunnels open</Muted>
        ) : (
          <ul className="flex flex-col">
            {tunnels.map((tunnel) => (
              <TunnelRow key={tunnel.id} tunnel={tunnel} />
            ))}
          </ul>
        )}
        <Disclosure
          label="Open tunnel"
          open={form === "tunnel"}
          onToggle={() => toggle("tunnel")}
        />
        {form === "tunnel" && <OpenTunnelForm onDone={closeForm} />}
      </Section>
    </>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col">
      <h3 className="px-1.5 pt-0.5 pb-1 text-meta font-medium text-fg-muted">{title}</h3>
      {children}
    </section>
  );
}

function Muted({ children }: { readonly children: ReactNode }) {
  return <p className="px-1.5 py-1 text-label text-fg-faint">{children}</p>;
}

interface DisclosureProps {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}

function Disclosure({ label, open, onToggle }: DisclosureProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-expanded={open}
      onClick={onToggle}
      className="mt-0.5 w-fit text-fg-muted"
    >
      <Icon icon={PlusIcon} />
      {label}
    </Button>
  );
}
