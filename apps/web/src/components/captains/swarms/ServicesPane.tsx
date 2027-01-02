import {
  CheckCircle as CheckCircleIcon,
  DangerTriangle as DangerTriangleIcon,
  Servers as ServersIcon,
  X as XIcon,
  XCircle as XCircleIcon,
} from "@mynaui/icons-react";
import { WorkingDots } from "@/components/captains/primitives";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { type CrewLook, CrewMark, slotName } from "./CrewMark.tsx";

const FIRST_PORT = 20_000;
const PORTS_PER_SLOT = 20;

export const slotPorts = (slot: number) => {
  const web = FIRST_PORT + PORTS_PER_SLOT * slot;
  return { web, api: web + 1 };
};

export interface ServiceSlot {
  readonly slot: number;
  readonly look: CrewLook;
  readonly branch: string;
  /** The first port the slot really got. Left out, it follows from the slot number. */
  readonly port?: number | undefined;
  /** Null when nothing reports whether the services run. */
  readonly health: "healthy" | "starting" | "down" | null;
}

export interface MergeOverlap {
  readonly path: string;
  readonly crew: ReadonlyArray<{ readonly name: string; readonly look: CrewLook }>;
}

export interface ServicesPaneProps {
  readonly slots: ReadonlyArray<ServiceSlot>;
  readonly keepAwake: boolean;
  readonly overlaps: ReadonlyArray<MergeOverlap>;
  /** False inside a tab strip that already names the pane. */
  readonly showTab?: boolean;
  readonly onKeepAwakeChange: (keepAwake: boolean) => void;
  readonly onCompare: () => void;
  readonly onClose?: () => void;
}

export function ServicesPane({
  slots,
  keepAwake,
  overlaps,
  showTab = true,
  onKeepAwakeChange,
  onCompare,
  onClose,
}: ServicesPaneProps) {
  return (
    <section aria-label="Services" className="@container/services flex min-h-0 flex-1 flex-col">
      <header className="flex h-11 shrink-0 items-center px-2">
        {showTab && <ServicesTab onClose={onClose} />}
        <span className="flex-1" />
        <div className="flex items-center gap-2 pr-2 text-label text-fg-secondary">
          Keep awake
          <Switch
            aria-label="Keep awake"
            checked={keepAwake}
            onCheckedChange={(awake) => onKeepAwakeChange(awake)}
            className="h-4.5 w-7.5 [&>span]:size-3.5 [&>span]:data-checked:translate-x-3"
          />
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4.5 pt-0.5 pb-4">
        {slots.length === 0 && (
          <p className="grid flex-1 place-items-center text-label text-fg-muted">No worktrees</p>
        )}
        <ul className="flex flex-col gap-0.5">
          {slots.map((slot) => (
            <SlotRow key={slot.slot} slot={slot} />
          ))}
        </ul>
        {overlaps.length > 0 && <OverlapCard overlaps={overlaps} onCompare={onCompare} />}
      </div>
    </section>
  );
}

function ServicesTab({ onClose }: { readonly onClose: (() => void) | undefined }) {
  return (
    <div className="flex h-7 items-center gap-1.5 rounded-control bg-selected pr-2.5 pl-[0.5625rem] text-label font-semibold text-fg has-[button]:pr-0.5">
      <Icon icon={ServersIcon} className="size-3.75" />
      <h3>Services</h3>
      {onClose !== undefined && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close"
          onClick={onClose}
          className="text-fg-faint"
        >
          <Icon icon={XIcon} className="size-3.25" />
        </Button>
      )}
    </div>
  );
}

function SlotRow({ slot }: { readonly slot: ServiceSlot }) {
  const ports =
    slot.port === undefined ? slotPorts(slot.slot) : { web: slot.port, api: slot.port + 1 };
  return (
    <li className="flex h-8 items-center gap-2.5 px-0.5">
      <CrewMark look={slot.look} />
      <span className="w-12.5 shrink-0 text-label font-medium text-fg tabular-nums">
        {slotName(slot.slot)}
      </span>
      <span title={slot.branch} className="min-w-0 flex-1 truncate text-label text-fg-secondary">
        {slot.branch}
      </span>
      <Port label="Web" port={ports.web} />
      <Port label="API" port={ports.api} />
      {slot.health !== null && <Health health={slot.health} />}
    </li>
  );
}

function Port({ label, port }: { readonly label: string; readonly port: number }) {
  return (
    <span className="flex shrink-0 items-center gap-2 pl-1 text-meta text-fg-faint">
      <span className="@max-[26rem]/services:sr-only">{label}</span>
      <span className="type-mono-label text-fg-secondary">{port}</span>
    </span>
  );
}

function Health({ health }: { readonly health: NonNullable<ServiceSlot["health"]> }) {
  if (health === "starting") return <WorkingDots label="Starting" className="mx-px" />;
  const healthy = health === "healthy";
  const label = healthy ? "Healthy" : "Down";
  return (
    <span role="img" aria-label={label} title={label} className="shrink-0">
      <Icon
        icon={healthy ? CheckCircleIcon : XCircleIcon}
        className={healthy ? "size-3.75 text-success" : "size-3.75 text-danger"}
      />
    </span>
  );
}

function OverlapCard({
  overlaps,
  onCompare,
}: {
  readonly overlaps: ReadonlyArray<MergeOverlap>;
  readonly onCompare: () => void;
}) {
  return (
    <section
      aria-label="Merge overlap"
      className="mt-3 flex shrink-0 flex-col gap-1.5 rounded-card bg-panel shadow-raised px-3 py-2.5"
    >
      <div className="flex items-center gap-2">
        <Icon icon={DangerTriangleIcon} className="size-3.75 shrink-0 text-priority-high" />
        <h4 className="flex-1 text-label font-semibold text-fg">Merge overlap</h4>
        <Button size="sm" onClick={onCompare} className="px-2 font-medium">
          Compare
        </Button>
      </div>
      <ul className="flex flex-col gap-1.5">
        {overlaps.map(({ path, crew }) => (
          <li key={path} className="flex h-5.5 items-center gap-2">
            <span
              title={path}
              className="type-mono-label min-w-0 flex-1 truncate text-fg-secondary"
            >
              {path}
            </span>
            {crew.map(({ name, look }) => (
              <span key={name} role="img" aria-label={name} title={name} className="shrink-0">
                <CrewMark look={look} size="sm" />
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
