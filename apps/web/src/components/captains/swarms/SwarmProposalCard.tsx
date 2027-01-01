import type { CaptainSwarm, ProviderKind, SwarmStatus } from "@scuttle/contracts";
import {
  CheckCircle as CheckCircleIcon,
  DangerTriangle as DangerTriangleIcon,
  Pause as PauseIcon,
  XCircle as XCircleIcon,
} from "@mynaui/icons-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { WorkingDots } from "@/components/captains/primitives";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { CrewMark, type CrewLook, slotName } from "./CrewMark.tsx";
import {
  draftToLimits,
  formatLimit,
  formatUsd,
  LIMIT_CELLS,
  limitsToDraft,
  parseLimit,
  type SwarmLimits,
} from "./swarmLimits.ts";

export interface SwarmWorkerPlan {
  readonly id: string;
  readonly look: CrewLook;
  readonly task: string;
  readonly providerKind: ProviderKind;
  readonly modelLabel: string;
  readonly slot: number;
}

export interface SwarmProgress {
  readonly working: number;
  readonly spentUsd: number | null;
}

export interface SwarmProposalCardProps {
  readonly swarm: CaptainSwarm;
  readonly goalKey: string | null;
  readonly workers: ReadonlyArray<SwarmWorkerPlan>;
  readonly progress?: SwarmProgress;
  /** Receives the limits as shown, including edits. The card goes live when it resolves. */
  readonly onApprove: (limits: SwarmLimits) => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
}

type Request = "idle" | "approving" | "dismissing" | "launched";

export function SwarmProposalCard({
  swarm,
  goalKey,
  workers,
  progress,
  onApprove,
  onDismiss,
}: SwarmProposalCardProps) {
  const [draft, setDraft] = useState(() => limitsToDraft(swarm));
  const [edited, setEdited] = useState(false);
  const [editing, setEditing] = useState(false);
  const [request, setRequest] = useState<Request>("idle");
  const [error, setError] = useState<string | null>(null);

  const proposed = swarm.status === "proposed";
  const status: SwarmStatus = proposed && request === "launched" ? "running" : swarm.status;
  const parsed = draftToLimits(draft, swarm);
  const limits = edited && (proposed || request === "launched") ? (parsed ?? swarm) : swarm;
  const typedWorkers = editing ? parseLimit("plannedWorkers", draft.plannedWorkers, swarm) : null;
  const workerCount = typedWorkers ?? limits.plannedWorkers;
  const busy = request === "approving" || request === "dismissing";

  const send = async (next: Request, work: () => Promise<unknown>, failure: string) => {
    setRequest(next);
    setError(null);
    try {
      await work();
      setRequest(next === "approving" ? "launched" : "idle");
      setEditing(false);
    } catch {
      setRequest("idle");
      setError(failure);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && parsed !== null) setEditing(false);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDraft(limitsToDraft(swarm));
      setEdited(false);
      setEditing(false);
    }
  };

  return (
    <section
      aria-label={swarm.title}
      className="@container/swarm flex w-full flex-col gap-3.5 rounded-bubble border border-edge bg-panel p-4"
    >
      <header className="flex flex-col gap-[0.1875rem]">
        <div className="flex items-center gap-3">
          <h3 className="min-w-0 flex-1 text-question font-semibold text-fg">{swarm.title}</h3>
          {goalKey !== null && (
            <span className="type-mono-label max-w-[45%] shrink-0 truncate text-fg-muted">
              {goalKey}
            </span>
          )}
        </div>
        {swarm.brief.trim() !== swarm.title.trim() && (
          <p className="text-label text-fg-muted">{swarm.brief}</p>
        )}
      </header>

      <ul className="flex flex-col">
        {workers.map((worker, index) => (
          <WorkerRow key={worker.id} worker={worker} off={index >= workerCount} />
        ))}
      </ul>

      <div className="flex flex-col gap-2">
        <h4 className="text-label font-medium text-fg-muted">Hard limits</h4>
        <div className="grid grid-cols-3 gap-2">
          {LIMIT_CELLS.map(({ key, label }, index) => {
            const invalid = parseLimit(key, draft[key], swarm) === undefined;
            return (
              <label
                key={key}
                className={cn(
                  "flex min-w-0 flex-col gap-px rounded-option bg-(--wash) px-3 pt-2.25 pb-2.5",
                  editing && "cursor-text focus-within:shadow-focus hover:bg-(--wash-strong)",
                )}
              >
                {editing ? (
                  <span
                    className={cn(
                      "flex text-verdict font-semibold",
                      invalid ? "text-danger" : "text-fg",
                    )}
                  >
                    {key === "maxBudgetUsd" && "$"}
                    <input
                      autoFocus={index === 0}
                      aria-label={label}
                      aria-invalid={invalid}
                      inputMode={key === "maxBudgetUsd" ? "decimal" : "numeric"}
                      autoComplete="off"
                      placeholder="None"
                      disabled={busy}
                      value={draft[key]}
                      onChange={(event) => {
                        setDraft({ ...draft, [key]: event.target.value });
                        setEdited(true);
                      }}
                      onKeyDown={onKeyDown}
                      className="h-6 w-full min-w-0 bg-transparent tabular-nums outline-none placeholder:text-fg-faint"
                    />
                  </span>
                ) : (
                  <span className="truncate text-verdict font-semibold text-fg tabular-nums">
                    {formatLimit(key, limits[key])}
                  </span>
                )}
                <span className="text-meta text-fg-muted">{label}</span>
              </label>
            );
          })}
        </div>
      </div>

      {error !== null && <DialogAlert message={error} />}

      {status === "proposed" ? (
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="lg"
            disabled={busy}
            onClick={() => void send("dismissing", onDismiss, "Couldn't dismiss")}
            className="-ml-2.5 px-2.5 text-button font-medium"
          >
            Dismiss
          </Button>
          <span className="flex-1" />
          <Button
            size="lg"
            disabled={busy || (editing && parsed === null)}
            onClick={() => setEditing(!editing)}
            className="px-3 text-button font-medium"
          >
            {editing ? "Done" : "Edit plan"}
          </Button>
          <Button
            variant="primary"
            size="lg"
            disabled={busy || parsed === null}
            onClick={() =>
              parsed !== null && void send("approving", () => onApprove(parsed), "Couldn't launch")
            }
            className="px-3.5 text-button"
          >
            {request === "approving" && <DotSpinner variant="working" label="Launching" />}
            Approve & launch
          </Button>
        </div>
      ) : (
        <LiveRow status={status} progress={progress} limits={limits} />
      )}
    </section>
  );
}

function WorkerRow({ worker, off }: { readonly worker: SwarmWorkerPlan; readonly off: boolean }) {
  return (
    <li
      className={cn(
        "flex h-9 items-center gap-2.5 transition-opacity duration-(--dur-hover) ease-hover",
        off && "opacity-40",
      )}
    >
      <CrewMark look={worker.look} size="lg" />
      <span title={worker.task} className="min-w-0 flex-1 truncate text-body text-fg">
        {worker.task}
      </span>
      <span
        title={worker.modelLabel}
        className="flex w-33.5 shrink-0 items-center gap-1.5 text-label text-fg-secondary @max-[26rem]/swarm:w-auto"
      >
        <BrandLogo brand={worker.providerKind} className="size-3.5 shrink-0" />
        <span className="truncate @max-[26rem]/swarm:sr-only">{worker.modelLabel}</span>
      </span>
      <span className="w-11 shrink-0 text-right text-label text-fg-faint tabular-nums">
        {slotName(worker.slot)}
      </span>
    </li>
  );
}

const STATUS_LOOK: Record<
  Exclude<SwarmStatus, "proposed">,
  { readonly label: string; readonly mark: ReactNode }
> = {
  running: { label: "Working", mark: <WorkingDots /> },
  paused: { label: "Paused", mark: <Icon icon={PauseIcon} className="size-3.75" /> },
  completed: {
    label: "Done",
    mark: <Icon icon={CheckCircleIcon} className="size-3.75 text-success" />,
  },
  canceled: { label: "Canceled", mark: <Icon icon={XCircleIcon} className="size-3.75" /> },
  failed: {
    label: "Failed",
    mark: <Icon icon={DangerTriangleIcon} className="size-3.75 text-danger" />,
  },
};

function LiveRow({
  status,
  progress,
  limits,
}: {
  readonly status: Exclude<SwarmStatus, "proposed">;
  readonly progress: SwarmProgress | undefined;
  readonly limits: SwarmLimits;
}) {
  const { label, mark } = STATUS_LOOK[status];
  const spent = progress?.spentUsd ?? null;
  const counted = status === "running" && progress !== undefined && progress.working > 0;
  return (
    <div role="status" className="flex h-8 items-center gap-2 text-label text-fg-muted">
      {mark}
      <span className="font-medium text-fg">{counted ? `${progress.working} working` : label}</span>
      <span className="flex-1" />
      {spent !== null && (
        <span className="tabular-nums">
          {limits.maxBudgetUsd === null
            ? formatUsd(spent)
            : `${formatUsd(spent)} of ${formatUsd(limits.maxBudgetUsd)}`}
        </span>
      )}
    </div>
  );
}
