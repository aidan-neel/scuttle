import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus, LinkedEnvironment } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import type { Feedback } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { cn } from "@/lib/utils";
import { AnchoredGroup } from "./AnchoredGroup.tsx";
import { getCloudApi } from "./cloudClient.ts";
import { CloudFeedbackRow } from "./CloudFeedback.tsx";
import { environmentPlatform, lastSeenLabel } from "./cloudFormat.ts";
import { CloudLinkCard } from "./CloudLinkCard.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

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

function OnlineBadge({ online }: { readonly online: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-meta text-fg-muted">
      <span className={cn("size-1.5 rounded-full", online ? "bg-success" : "bg-fg-faint")} />
      {online ? "Online" : "Offline"}
    </span>
  );
}

function EnvironmentRow({
  environment,
  nowMs,
  onRemove,
}: {
  readonly environment: LinkedEnvironment;
  readonly nowMs: number;
  readonly onRemove: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex items-center gap-2">
          <span className="truncate text-body text-fg">{environment.name}</span>
          <OnlineBadge online={environment.status === "online"} />
        </div>
        <div className="mt-0.5 truncate text-label text-fg-muted">
          {environmentPlatform(environment)} · {lastSeenLabel(environment.lastSeenAt, nowMs)}
        </div>
      </div>
      <Button variant="ghost" size="sm" onClick={onRemove}>
        Remove
      </Button>
    </div>
  );
}

function EnvironmentsSkeleton() {
  return (
    <div aria-hidden className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-body text-fg">workstation</div>
        <div className="mt-0.5 text-label text-fg-muted">Linux · x64 · Last seen 2m ago</div>
      </div>
      <span skullet-block="" className="h-6 w-16 shrink-0 rounded-chip" />
    </div>
  );
}

function EnvironmentList({
  environments,
  nowMs,
  onRemove,
}: {
  readonly environments: ReadonlyArray<LinkedEnvironment>;
  readonly nowMs: number;
  readonly onRemove: (environment: LinkedEnvironment) => void;
}) {
  if (environments.length === 0) {
    return (
      <SettingsRow
        title="No linked environments"
        description="Machines you link with scuttle pair show up here."
      />
    );
  }

  return (
    <div className="divide-y divide-line">
      {environments.map((environment) => (
        <EnvironmentRow
          key={environment.id}
          environment={environment}
          nowMs={nowMs}
          onRemove={() => onRemove(environment)}
        />
      ))}
    </div>
  );
}

function LinkedEnvironmentsGroup({ refreshToken }: { readonly refreshToken: number }) {
  const [environments, setEnvironments] = useState<ReadonlyArray<LinkedEnvironment> | null>(null);
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<LinkedEnvironment | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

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

  return (
    <SettingsGroup title="Linked environments">
      {environments === null && error === null && (
        <Skeleton loading id="settings-cloud-environments" label="Loading linked environments">
          <EnvironmentsSkeleton />
        </Skeleton>
      )}
      {environments !== null && (
        <EnvironmentList
          environments={environments}
          nowMs={checkedAt}
          onRemove={(environment) => {
            setTarget(environment);
            setConfirmOpen(true);
          }}
        />
      )}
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

export function CloudEnvironments({ status }: { readonly status: CloudStatus }) {
  const [refreshToken, setRefreshToken] = useState(0);
  const signedIn = status.account.kind === "signed-in";

  return (
    <AnchoredGroup anchor={settingsGroupAnchor("cloud", "environments")} className="space-y-6">
      <CloudLinkCard
        cloudUrl={status.cloudUrl}
        signedIn={signedIn}
        onLinked={() => setRefreshToken((token) => token + 1)}
      />
      {signedIn ? (
        <LinkedEnvironmentsGroup refreshToken={refreshToken} />
      ) : (
        <SettingsGroup title="Linked environments">
          <SettingsRow
            title="Not signed in"
            description="Sign in to see the machines linked to your account."
          />
        </SettingsGroup>
      )}
    </AnchoredGroup>
  );
}
