import { Monitor as MonitorIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { LinkedEnvironment } from "@scuttle/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import type { Feedback } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isSelfEnvironment } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { cn } from "@/lib/utils";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { environmentPlatform, lastSeenLabel } from "./cloudFormat.ts";
import { SettingsGroup, StatusPill } from "./primitives.tsx";

const REFRESH_MS = 30_000;

type EnvironmentsFetch =
  | { readonly ok: true; readonly environments: ReadonlyArray<LinkedEnvironment> }
  | { readonly ok: false; readonly message: string };

const fetchEnvironments = async (): Promise<EnvironmentsFetch> => {
  try {
    const api = await getCloudApi();
    const { environments } = await api.listEnvironments();
    return { ok: true, environments };
  } catch (error) {
    return { ok: false, message: describeApiError(error, "Could not load linked environments.") };
  }
};

export function MachineTile({ className }: { readonly className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-control bg-fg/[0.045] text-fg-muted shadow-[inset_0_0_0_1px_var(--color-edge)]",
        className,
      )}
    >
      <Icon icon={MonitorIcon} className="size-[1.0625rem]" />
    </span>
  );
}

export function EnvironmentsEmptyState({
  title,
  description,
  action,
}: {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <MachineTile className="size-11 rounded-card" />
      <div className="mt-3.5 text-body font-medium text-fg">{title}</div>
      <p className="mt-1 max-w-[22rem] text-label text-pretty text-fg-muted">{description}</p>
      {action !== undefined && <div className="mt-4">{action}</div>}
    </div>
  );
}

function EnvironmentRow({
  environment,
  nowMs,
  selfLabel,
  onRemove,
}: {
  readonly environment: LinkedEnvironment;
  readonly nowMs: number;
  readonly selfLabel: string | null;
  readonly onRemove: () => void;
}) {
  const online = environment.status === "online";

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <MachineTile />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-body font-medium text-fg">{environment.name}</span>
          <StatusPill tone={online ? "success" : "neutral"}>
            {online ? "Online" : "Offline"}
          </StatusPill>
          {selfLabel !== null && <StatusPill tone="neutral">{selfLabel}</StatusPill>}
        </div>
        <div className="mt-0.5 truncate text-label text-fg-muted">
          {environmentPlatform(environment)} · v{environment.scuttleVersion} ·{" "}
          {lastSeenLabel(environment.lastSeenAt, nowMs)}
        </div>
      </div>
      <Button
        variant="ghost"
        size="md"
        className="-mr-2"
        aria-label={`Remove ${environment.name}`}
        onClick={onRemove}
      >
        Remove
      </Button>
    </div>
  );
}

function EnvironmentsSkeleton() {
  return (
    <div aria-hidden className="flex items-center gap-3 px-4 py-3">
      <span skullet-block="" className="size-8 shrink-0 rounded-control" />
      <div className="min-w-0 flex-1">
        <div className="text-body text-fg">workstation</div>
        <div className="mt-0.5 text-label text-fg-muted">Linux · x64 · Last seen 2m ago</div>
      </div>
      <span skullet-block="" className="h-7 w-16 shrink-0 rounded-control" />
    </div>
  );
}

export function LinkedEnvironmentList({ refreshToken }: { readonly refreshToken: number }) {
  const [environments, setEnvironments] = useState<ReadonlyArray<LinkedEnvironment> | null>(null);
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<LinkedEnvironment | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const machine = useLocalMachine();
  const selfLabel = machine.viewerIsHere ? "This machine" : "This server";

  const apply = (result: EnvironmentsFetch) => {
    setCheckedAt(Date.now());
    if (result.ok) {
      setEnvironments(result.environments);
      setError(null);
    } else {
      setError(result.message);
    }
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await fetchEnvironments();
      if (active) apply(result);
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refreshToken]);

  const remove = async () => {
    if (target === null) return;
    setFeedback(null);
    try {
      const api = await getCloudApi();
      await api.removeEnvironment(target.id);
      setFeedback({ tone: "ok", text: `Removed ${target.name}.` });
      apply(await fetchEnvironments());
    } catch (error) {
      setFeedback({
        tone: "error",
        text: describeApiError(error, "Could not remove the machine."),
      });
    }
  };

  const count = environments?.length ?? 0;

  return (
    <SettingsGroup title={count > 0 ? `Linked environments · ${count}` : "Linked environments"}>
      {environments === null && error === null && (
        <Skeleton loading id="settings-environments-list" label="Loading linked environments">
          <EnvironmentsSkeleton />
        </Skeleton>
      )}
      {environments !== null && environments.length === 0 && (
        <EnvironmentsEmptyState
          title="No linked environments yet"
          description="Use Link environment to add a remote machine."
        />
      )}
      {environments?.map((environment) => (
        <EnvironmentRow
          key={environment.id}
          environment={environment}
          nowMs={checkedAt}
          selfLabel={isSelfEnvironment(machine, environment.id) ? selfLabel : null}
          onRemove={() => {
            setTarget(environment);
            setConfirmOpen(true);
          }}
        />
      ))}
      <CloudFeedbackRow feedback={error === null ? null : { tone: "error", text: error }} />
      <CloudFeedbackRow feedback={feedback} />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Remove ${target?.name ?? "this machine"}?`}
        description="Scuttle Connect forgets this machine and revokes its machine token. Run scuttle pair on it again to link it back."
        confirmLabel="Remove"
        onConfirm={remove}
      />
    </SettingsGroup>
  );
}
