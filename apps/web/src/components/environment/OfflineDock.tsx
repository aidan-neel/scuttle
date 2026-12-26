import { CloudOff } from "@mynaui/icons-react";
import { resourceValue } from "@scuttle/client-runtime";
import type { CloudAgent, CloudThread } from "@scuttle/contracts";
import { createContext, use, useState } from "react";
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { ComposerDock } from "@/components/thread/ComposerDock.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { isReachable, useFleet } from "@/lib/fleet.tsx";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import { useServerOnline } from "@/lib/serverLink.ts";
import { syncedThrough } from "./environmentClient.ts";
import { LOCAL_TARGET, type TargetKey } from "./EnvironmentTargetList.tsx";

const SyncLabel = createContext<string | null>(null);

export function useSyncedHistory(record: CloudAgent | CloudThread | undefined) {
  const { cloud } = useFleet();
  const inherited = use(SyncLabel);
  const [cache] = useState(() =>
    createResourceCache({
      fetch: async (id: string) => {
        if (!cloud?.userId) throw new Error("Sign in to view synced conversations.");
        return cloud.getCloudThreadDetail(id);
      },
      describeError: () => "Couldn’t load the synced history. Check your connection and try again.",
    }),
  );
  const id =
    record && !inherited && cloud?.userId
      ? "primaryThreadId" in record
        ? record.primaryThreadId
        : record.id
      : null;
  const state = useResource(cache, id);
  const detail = resourceValue(state);
  const turns = detail && !detail.thread.deletedAt ? detail.turns : [];
  const label = inherited ?? (record ? syncedThrough(record, turns) : null);

  return {
    state,
    detail,
    turns,
    label,
    retry: () => {
      if (id) cache.refresh(id);
    },
  };
}

export function OfflineDock({
  record,
  hostName,
  syncedLabel,
}: {
  record: CloudThread | CloudAgent;
  hostName: string;
  syncedLabel: string;
}) {
  const { local, selfId, machines } = useFleet();
  const online = useServerOnline();
  const [target, setTarget] = useState<TargetKey | null>(null);
  const localReady =
    local && online && record.environmentId !== null && record.environmentId !== selfId;
  const remote = machines.find(
    (m) => m.environment.id !== record.environmentId && isReachable(m),
  )?.environment;
  const staysPut = "isDefault" in record && record.isDefault === true;
  const destination = staysPut
    ? undefined
    : localReady
      ? ({ id: LOCAL_TARGET, name: "This machine" } as const)
      : remote;

  const close = () => setTarget(null);
  const subject =
    "primaryThreadId" in record
      ? ({ kind: "cloud-agent", agent: record } as const)
      : ({ kind: "cloud-thread", thread: record } as const);

  return (
    <ComposerDock>
      <div className="mx-auto flex w-full max-w-(--container-composer) flex-col gap-3 rounded-composer border border-edge bg-panel p-3 shadow-raised sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2">
          <Icon icon={CloudOff} className="mt-0.5 size-4 shrink-0 text-fg-muted" />
          <div className="min-w-0 wrap-anywhere">
            <h2 className="text-body font-medium text-fg">{hostName} is offline</h2>
            <p className="text-label text-fg-muted">
              {destination
                ? `Synced through ${syncedLabel}. Newer work stays on ${hostName}.`
                : `This conversation resumes when ${hostName} reconnects.`}
            </p>
          </div>
        </div>
        {destination && (
          <Button
            variant="primary"
            className="max-w-full sm:max-w-[45%]"
            onClick={() => setTarget(destination.id)}
          >
            <span className="truncate">Move to {destination.name}</span>
          </Button>
        )}
      </div>
      <SyncLabel value={syncedLabel}>
        <LazyMount when={target !== null} onDismiss={close}>
          <LazyMoveEnvironmentDialog
            subject={subject}
            initialTarget={target}
            open={target !== null}
            onOpenChange={close}
          />
        </LazyMount>
      </SyncLabel>
    </ComposerDock>
  );
}
