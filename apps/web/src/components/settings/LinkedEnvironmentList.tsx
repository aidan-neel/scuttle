import { describeApiError } from "@scuttle/client-runtime";
import type { LinkedEnvironment } from "@scuttle/contracts";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { Skeleton } from "skullet/react";
import type { Feedback } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { connectionLabel, useFleet } from "@/lib/fleet.tsx";
import {
  type FleetLoad,
  updateEnvironment,
  useFleetUpdateActions,
  useFleetUpdates,
} from "@/lib/fleetUpdateStore.ts";
import { isOwnLink } from "@/lib/localMachine.ts";
import { useEnvironmentHostCounts } from "@/lib/useFleetThreads.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { WEB_APP_VERSION } from "@/lib/webBuild.ts";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow, CloudUnavailableRow } from "./CloudFeedback.tsx";
import {
  environmentPlatform,
  hostCountsLabel,
  lastSeenLabel,
  unpairDescription,
} from "./cloudFormat.ts";
import { SettingsGroup, SettingsRow, StatusPill } from "./primitives.tsx";

const REFRESH_MS = 30_000;
const FIRST_CHECK_IN_MS = 30_000;
const connecting = (environment: LinkedEnvironment, now: number) => {
  const age = now - Date.parse(environment.createdAt);
  return (
    environment.status === "offline" &&
    environment.lastSeenAt === null &&
    age >= 0 &&
    age < FIRST_CHECK_IN_MS
  );
};
const ZERO_COUNTS = { agents: 0, threads: 0 };

type HostCounts = { readonly agents: number; readonly threads: number };

type EnvironmentsFetch =
  | { readonly ok: true; readonly environments: ReadonlyArray<LinkedEnvironment> }
  | { readonly ok: false; readonly message: string };

const fetchEnvironments = async (fresh = false): Promise<EnvironmentsFetch> => {
  try {
    const api = await getCloudApi();
    const { environments } = await api.listEnvironments({ fresh });
    return { ok: true, environments };
  } catch (error) {
    return { ok: false, message: describeApiError(error, "Could not load linked environments.") };
  }
};

const updateNeeded = (state: string) =>
  state === "available" || state === "failed" || state === "updating";

const localUpdateAvailable = (load: FleetLoad) =>
  load.kind === "ready" &&
  (load.overview.installApp ||
    load.overview.local.run?.phase === "running" ||
    load.overview.local.items.some((item) => updateNeeded(item.state)));

const remoteUpdateAvailable = (load: FleetLoad, id: string) => {
  if (load.kind !== "ready" || load.overview.remote.kind !== "ready") return false;
  const environment = load.overview.remote.environments.find((item) => String(item.id) === id);
  if (environment === undefined) return false;
  if (environment.pendingUpdate !== undefined) return true;
  if (environment.updates === undefined) return false;

  return (
    environment.updates.run?.phase === "running" ||
    environment.updates.items.some((item) => updateNeeded(item.state))
  );
};

function HostRow({
  name,
  status,
  guidance,
  meta,
  counts,
  isSelf,
  showUpdate,
  updateDisabled,
  onUpdate,
  onUnpair,
}: {
  readonly name: string;
  readonly status: "Online" | "Offline" | "Connecting";
  readonly guidance?: string | undefined;
  readonly meta: string;
  readonly counts: HostCounts;
  readonly isSelf: boolean;
  readonly showUpdate: boolean;
  readonly updateDisabled: boolean;
  readonly onUpdate: () => void;
  readonly onUnpair: (() => void) | undefined;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex min-w-0 items-center gap-2">
          <span title={name} className="truncate text-body font-medium text-fg">
            {name}
          </span>
          <span role="status" aria-label={name}>
            <StatusPill tone={status === "Online" ? "success" : "neutral"}>{status}</StatusPill>
          </span>
          {isSelf && <StatusPill tone="neutral">This machine</StatusPill>}
        </div>
        <div title={meta} className="mt-0.5 truncate text-label text-fg-muted">
          {meta}
        </div>
        {guidance && <p className="mt-1 text-label text-fg-secondary">{guidance}</p>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
        <span className="text-meta whitespace-nowrap text-fg-muted tabular-nums">
          {hostCountsLabel(counts)}
        </span>
        {showUpdate && (
          <Button
            variant="secondary"
            size="md"
            aria-label={`Update ${name}`}
            disabled={updateDisabled}
            onClick={onUpdate}
          >
            Update
          </Button>
        )}
        {onUnpair !== undefined && (
          <Button
            variant="ghost"
            size="md"
            className="-mr-2"
            aria-label={`Unpair ${name}`}
            onClick={onUnpair}
          >
            Unpair
          </Button>
        )}
      </div>
    </div>
  );
}

interface LinkedEnvironmentListProps {
  readonly refreshToken: number;
  readonly signedIn: boolean;
  readonly accountLoading?: boolean;
  readonly accountError?: string | null;
  readonly onSignIn: () => void;
  readonly onRetryAccount?: () => void;
  readonly children?: ReactNode;
}

export function LinkedEnvironmentList({
  refreshToken,
  signedIn,
  accountLoading = false,
  accountError = null,
  onSignIn,
  onRetryAccount,
  children,
}: LinkedEnvironmentListProps) {
  const [environments, setEnvironments] = useState<ReadonlyArray<LinkedEnvironment> | null>(null);
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<LinkedEnvironment | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const machine = useLocalMachine();
  const fleet = useFleet();
  const hostCounts = useEnvironmentHostCounts();
  const updates = useFleetUpdates();
  const { starting } = useFleetUpdateActions();

  const apply = (result: EnvironmentsFetch) => {
    setCheckedAt(Date.now());
    if (result.ok) {
      setEnvironments(result.environments);
      setError(null);
    } else {
      setError(result.message);
    }
  };

  const refreshFleet = useEffectEvent(() => fleet.refreshFleet());

  useEffect(() => {
    if (!signedIn || accountError !== null) {
      setEnvironments(null);
      setError(null);
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let pending = new Set<string>();
    const load = async () => {
      const result = await fetchEnvironments(pending.size > 0);
      if (!active) return;
      apply(result);
      if (result.ok) {
        if (result.environments.some((env) => pending.has(env.id) && env.status === "online"))
          refreshFleet();
        const now = Date.now();
        pending = new Set(
          result.environments.filter((env) => connecting(env, now)).map((env) => env.id),
        );
      }
      timer = setTimeout(() => void load(), result.ok && pending.size > 0 ? 2500 : REFRESH_MS);
    };
    void load();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [refreshToken, signedIn, accountError]);

  const isSelf = (environment: LinkedEnvironment) =>
    isOwnLink(machine, environment) ||
    (fleet.selfId !== null && String(environment.id) === String(fleet.selfId));
  const selfEnvironment = environments?.find(isSelf);
  const linked = environments?.filter((environment) => !isSelf(environment)) ?? [];
  const countsFor = (key: string): HostCounts => hostCounts.get(key) ?? ZERO_COUNTS;
  const startUpdate = async (hostId: string) => {
    setFeedback(null);
    try {
      await updateEnvironment(hostId);
    } catch (cause) {
      setFeedback({
        tone: "error",
        text: describeApiError(cause, "Could not start updates."),
      });
    }
  };

  const unpair = async () => {
    if (target === null) return;
    setFeedback(null);
    try {
      const api = await getCloudApi();
      await api.removeEnvironment(target.id);
      setFeedback({ tone: "ok", text: `Unpaired ${target.name}.` });
      apply(await fetchEnvironments());
      fleet.refreshFleet();
    } catch (cause) {
      setFeedback({
        tone: "error",
        text: describeApiError(cause, "Could not unpair the machine."),
      });
    }
  };

  const selfName = selfEnvironment?.name ?? machine.linked?.name ?? machine.label;
  const selfPlatform = selfEnvironment
    ? environmentPlatform(selfEnvironment)
    : (machine.detail ?? "");
  const selfVersion = `v${selfEnvironment?.scuttleVersion ?? WEB_APP_VERSION}`;
  const selfMeta = [selfPlatform, selfVersion, "This machine"].filter(Boolean).join(" · ");
  const nowMs = checkedAt;
  const routeFor = (environment: LinkedEnvironment) => {
    const fleetMachine = fleet.machines.find(
      (entry) => String(entry.environment.id) === String(environment.id),
    );
    return fleetMachine === undefined ? "Online" : connectionLabel(fleetMachine);
  };
  const remoteMeta = (environment: LinkedEnvironment) => {
    const online = environment.status === "online";
    const detail = online ? routeFor(environment) : lastSeenLabel(environment.lastSeenAt, nowMs);
    return [
      environmentPlatform(environment),
      `v${environment.scuttleVersion}`,
      environment.lastSeenAt === null && !online ? null : detail,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const targetCounts = target === null ? ZERO_COUNTS : countsFor(String(target.id));

  return (
    <>
      <SettingsGroup title="Machines">
        <HostRow
          name={selfName}
          status="Online"
          meta={selfMeta}
          counts={countsFor("local")}
          isSelf
          showUpdate={localUpdateAvailable(updates)}
          updateDisabled={starting}
          onUpdate={() => void startUpdate("local")}
          onUnpair={undefined}
        />
        {accountLoading ? (
          <SettingsRow title="Checking your account" />
        ) : accountError !== null ? (
          <CloudUnavailableRow message={accountError} onRetry={() => onRetryAccount?.()} />
        ) : !signedIn ? (
          <SettingsRow
            title="Sign in to link machines"
            description="Scuttle Connect syncs your account and conversation history across your machines."
            control={
              <Button variant="primary" size="md" onClick={onSignIn}>
                Sign in
              </Button>
            }
          />
        ) : environments === null && error === null ? (
          <Skeleton loading id="settings-environments-list" label="Loading linked environments">
            <SettingsRow title="Loading linked machines" />
          </Skeleton>
        ) : (
          <>
            {linked.map((environment) => {
              const online = environment.status === "online";
              const waiting = connecting(environment, nowMs);
              return (
                <HostRow
                  key={environment.id}
                  name={environment.name}
                  status={online ? "Online" : waiting ? "Connecting" : "Offline"}
                  guidance={
                    online || environment.lastSeenAt !== null
                      ? undefined
                      : waiting
                        ? "Code approved. Keep scuttle pair running while we wait for this machine to check in."
                        : "This machine hasn’t checked in. Check the pairing terminal and run scuttle status on the remote machine."
                  }
                  meta={remoteMeta(environment)}
                  counts={countsFor(String(environment.id))}
                  isSelf={false}
                  showUpdate={remoteUpdateAvailable(updates, String(environment.id))}
                  updateDisabled={!online || starting}
                  onUpdate={() => void startUpdate(String(environment.id))}
                  onUnpair={() => {
                    setTarget(environment);
                    setConfirmOpen(true);
                  }}
                />
              );
            })}
            {environments !== null && linked.length === 0 && (
              <p className="px-4 py-3 text-label text-fg-muted">
                Link another machine to move work between them.
              </p>
            )}
            <CloudFeedbackRow feedback={error === null ? null : { tone: "error", text: error }} />
            <CloudFeedbackRow feedback={feedback} />
          </>
        )}
        {children}
      </SettingsGroup>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Unpair ${target?.name ?? "this machine"}?`}
        description={target === null ? "" : unpairDescription(target.name, targetCounts)}
        confirmLabel="Unpair"
        onConfirm={unpair}
      />
    </>
  );
}
