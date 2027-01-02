import { Download as DownloadIcon, Refresh as RefreshIcon } from "@mynaui/icons-react";
import { createScuttleUpdateApi, describeApiError } from "@scuttle/client-runtime";
import { DesktopUpdateTrack, type ProviderUpdateStatus } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  checkDesktopUpdate,
  getUpdateSnapshot,
  installDesktopUpdate,
  resolveScuttleUpdate,
  type ScuttleUpdateView,
  setDesktopUpdateTrack,
  setUpdateOverview,
  useUpdateSnapshot,
} from "@/lib/appUpdate.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import {
  refreshFleetUpdates,
  updateEverywhere,
  useFleetUpdateActions,
  useFleetUpdates,
} from "@/lib/fleetUpdateStore.ts";
import { summarizeFleet } from "@/lib/fleetUpdates.ts";
import { cn } from "@/lib/utils";
import { WEB_APP_BUILD_ID, WEB_APP_VERSION } from "@/lib/webBuild.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { type ProviderUpdateFeedback, ProviderUpdatesGroup } from "./ProviderUpdatesGroup.tsx";
import {
  ReleaseTrackRow,
  ScuttleUpdateControl,
  UpdateProgressBar,
  UpdateRowTitle,
} from "./UpdateControls.tsx";

const updateApi = createScuttleUpdateApi();

const isUpdateTrack = Schema.is(DesktopUpdateTrack);

const NEEDS_DESKTOP_CHECK: ReadonlySet<string> = new Set(["idle", "error"]);

export function UpdatesSection() {
  const { refreshWorkspace } = useWorkspaceActions();
  const desktopBridge = getDesktopBridge();
  const isDesktop = desktopBridge !== null;
  const { desktopState, overview } = useUpdateSnapshot();
  const fleetLoad = useFleetUpdates();
  const { starting: fleetStarting } = useFleetUpdateActions();
  const fleetSummary = fleetLoad.kind === "ready" ? summarizeFleet(fleetLoad.overview) : undefined;
  const fleetMachines = fleetSummary?.rows[0]?.machines ?? [];
  const hasFleetTargets =
    fleetMachines.length > 1 || (fleetMachines.length === 1 && fleetMachines[0] !== "This machine");
  const fleetBusy = fleetStarting || fleetSummary?.running === true;

  const [loading, setLoading] = useState(() => getUpdateSnapshot().overview === null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [scuttleBusy, setScuttleBusy] = useState(false);
  const [switchingTrack, setSwitchingTrack] = useState(false);
  const [savingAutoUpdate, setSavingAutoUpdate] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [checkingProviderIds, setCheckingProviderIds] = useState<ReadonlySet<string>>(new Set());
  const [updatingProviderIds, setUpdatingProviderIds] = useState<ReadonlySet<string>>(new Set());
  const [providerMessages, setProviderMessages] = useState<
    Readonly<Record<string, ProviderUpdateFeedback>>
  >({});
  const [error, setError] = useState<string | null>(null);

  const loadOverview = async (refresh = false, silent = false) => {
    setLoading(true);
    setError(null);
    try {
      const next = refresh
        ? await updateApi.checkAll({ clientBuildId: WEB_APP_BUILD_ID })
        : await updateApi.getOverview({ clientBuildId: WEB_APP_BUILD_ID });
      setUpdateOverview(next);
      if (refresh) {
        setProviderMessages({});
        refreshFleetUpdates();
      }
    } catch (err) {
      if (getUpdateSnapshot().overview === null || refresh || !silent) {
        setError(describeApiError(err, "Failed to check for updates."));
      }
    } finally {
      setLoading(false);
    }
  };

  const runScuttleAction = async (action: () => Promise<void>, fallback: string) => {
    setScuttleBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(describeApiError(err, fallback));
    } finally {
      setScuttleBusy(false);
    }
  };

  const checkScuttle = () =>
    isDesktop
      ? runScuttleAction(checkDesktopUpdate, "Failed to check for updates.")
      : loadOverview(true);

  useEffect(() => {
    void loadOverview(false, getUpdateSnapshot().overview !== null);
    const current = getUpdateSnapshot().desktopState;
    if (isDesktop && (current === null || NEEDS_DESKTOP_CHECK.has(current.status))) {
      void runScuttleAction(checkDesktopUpdate, "Failed to check for updates.");
    }
  }, []);

  useEffect(() => {
    const active = overview?.providers.filter((entry) => entry.status === "updating") ?? [];
    if (!active.length || loading) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await Promise.allSettled(
        active.map(async (entry) => {
          const next = await updateApi.checkProvider(entry.providerId);
          if (!cancelled && next.status !== "updating") replaceProvider(entry.providerId, next);
        }),
      );
      if (!cancelled) timer = setTimeout(poll, 3000);
    };
    timer = setTimeout(poll, 3000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [overview, loading]);

  const checkAll = async () => {
    setCheckingAll(true);
    setNotice(null);
    try {
      const checkDesktop = isDesktop && desktopState?.status !== "unsupported";
      await Promise.all([loadOverview(true, true), checkDesktop ? checkScuttle() : null]);
    } finally {
      setCheckingAll(false);
    }
  };

  const switchTrack = async (track: DesktopUpdateTrack) => {
    setSwitchingTrack(true);
    setNotice(null);
    await runScuttleAction(
      () => setDesktopUpdateTrack(track),
      "Failed to switch the release track.",
    );
    setSwitchingTrack(false);
  };

  const selfUpdate = () =>
    runScuttleAction(async () => {
      setNotice(null);
      const result = await updateApi.applyWebUpdate();
      setNotice(result.message);
      await loadOverview(false, true);
      const latest = getUpdateSnapshot().overview;
      if (result.reloadRequired && latest !== null) {
        setUpdateOverview({
          ...latest,
          web: {
            ...latest.web,
            status: "reload-required",
            canSelfUpdate: true,
            message: result.message,
          },
        });
      }
    }, "Failed to update Scuttle.");

  const replaceProvider = (providerId: string, status: ProviderUpdateStatus) => {
    const latest = getUpdateSnapshot().overview;
    if (latest === null) return;

    setUpdateOverview({
      ...latest,
      providers: latest.providers.map((item) => (item.providerId === providerId ? status : item)),
    });
  };

  const changeAutoUpdate = async (enabled: boolean) => {
    setSavingAutoUpdate(true);
    setError(null);
    try {
      const { autoUpdateProviders } = await updateApi.updateSettings({
        autoUpdateProviders: enabled,
      });
      const latest = getUpdateSnapshot().overview;
      if (latest !== null) {
        setUpdateOverview({ ...latest, providerAutoUpdate: autoUpdateProviders ? "on" : "off" });
      }
    } catch (err) {
      setError(describeApiError(err, "Could not save the automatic update setting."));
    } finally {
      setSavingAutoUpdate(false);
    }
  };

  const setProviderMessage = (providerId: string, feedback: ProviderUpdateFeedback) =>
    setProviderMessages((prev) => ({ ...prev, [providerId]: feedback }));

  const runProviderAction = async (
    providerId: string,
    operation: "check" | "update",
    setPendingIds: Dispatch<SetStateAction<ReadonlySet<string>>>,
    action: () => Promise<void>,
    fallback: string,
  ) => {
    setPendingIds((prev) => new Set(prev).add(providerId));
    setProviderMessages(({ [providerId]: _cleared, ...rest }) => rest);
    try {
      await action();
    } catch (err) {
      setProviderMessage(providerId, {
        tone: "error",
        operation,
        text: describeApiError(err, fallback),
      });
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(providerId);
        return next;
      });
    }
  };

  const checkSingleProvider = (providerId: string) =>
    runProviderAction(
      providerId,
      "check",
      setCheckingProviderIds,
      async () => {
        replaceProvider(providerId, await updateApi.checkProvider(providerId));
        refreshFleetUpdates();
      },
      "Update check failed.",
    );

  const updateSingleProvider = (providerId: string) =>
    runProviderAction(
      providerId,
      "update",
      setUpdatingProviderIds,
      async () => {
        const result = await updateApi.applyProviderUpdate(providerId);
        if (!result.ok) throw new Error(result.message);
        setProviderMessage(providerId, { tone: "ok", text: result.message });
        if (result.providerStatus) replaceProvider(providerId, result.providerStatus);
        refreshFleetUpdates();
        await refreshWorkspace().catch((err) =>
          setError(describeApiError(err, "Could not refresh the workspace.")),
        );
      },
      "Provider update failed.",
    );

  const view: ScuttleUpdateView =
    !isDesktop && loading && overview === null
      ? { kind: "checking" }
      : resolveScuttleUpdate({ isDesktop, desktopState, overview });
  const version = isDesktop
    ? (desktopState?.currentVersion ?? desktopBridge.info?.appVersion ?? WEB_APP_VERSION)
    : (overview?.web.currentVersion ?? WEB_APP_VERSION);
  const channel = desktopState?.channel;
  const description = notice ?? (isDesktop ? desktopState?.message : overview?.web.message);
  const providerBusy = checkingProviderIds.size > 0 || updatingProviderIds.size > 0;
  const busy = scuttleBusy || checkingAll || loading || providerBusy;
  const trackLocked = view.kind === "downloading" || view.kind === "restarting" || switchingTrack;

  return (
    <>
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={busy || trackLocked}
          onClick={() => void checkAll()}
        >
          <Icon
            icon={RefreshIcon}
            className={cn((checkingAll || loading) && "motion-safe:animate-spin")}
          />
          {checkingAll || loading ? "Checking…" : "Check all"}
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-row border border-danger/30 bg-danger/10 px-3 py-2 text-label text-danger"
        >
          {error}
        </div>
      )}

      <SettingsGroup title="Scuttle">
        <div>
          <SettingsRow
            title={
              <UpdateRowTitle
                name="Scuttle"
                version={version}
                tag={
                  view.kind !== "unsupported" && channel && channel !== "stable"
                    ? channel
                    : undefined
                }
              />
            }
            description={description}
            control={
              <div className="flex items-center gap-2">
                {hasFleetTargets && fleetSummary?.canUpdate === true && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy || fleetBusy}
                    onClick={() =>
                      void runScuttleAction(
                        () => updateEverywhere(),
                        "Failed to update Scuttle across devices.",
                      )
                    }
                  >
                    <Icon icon={DownloadIcon} />
                    Update all devices
                  </Button>
                )}
                <ScuttleUpdateControl
                  view={view}
                  busy={busy || fleetBusy}
                  updating={scuttleBusy || fleetBusy}
                  onCheck={() => void checkScuttle()}
                  onInstall={() =>
                    void runScuttleAction(installDesktopUpdate, "Failed to update Scuttle.")
                  }
                  onSelfUpdate={() => void selfUpdate()}
                />
              </div>
            }
          />
          {view.kind === "downloading" && view.progress !== undefined && (
            <div className="px-4 pb-3">
              <UpdateProgressBar progress={view.progress} />
            </div>
          )}
        </div>
        {desktopBridge?.setUpdateTrack !== undefined && view.kind !== "unsupported" && (
          <ReleaseTrackRow
            track={isUpdateTrack(channel) ? channel : "stable"}
            disabled={trackLocked}
            onTrackChange={(track) => void switchTrack(track)}
          />
        )}
      </SettingsGroup>

      <ProviderUpdatesGroup
        providers={overview?.providers ?? null}
        autoUpdate={overview?.providerAutoUpdate}
        savingAutoUpdate={savingAutoUpdate}
        onAutoUpdateChange={(enabled) => void changeAutoUpdate(enabled)}
        loading={loading || checkingAll}
        checkingIds={checkingProviderIds}
        updatingIds={updatingProviderIds}
        messages={providerMessages}
        onCheckProvider={(id) => void checkSingleProvider(id)}
        onUpdateProvider={(id) => void updateSingleProvider(id)}
      />
    </>
  );
}
