import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import { createScuttleUpdateApi, describeApiError } from "@scuttle/client-runtime";
import type { DesktopUpdateState, ProviderUpdateStatus, UpdateOverview } from "@scuttle/contracts";
import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { cn } from "@/lib/utils";
import { WEB_APP_BUILD_ID, WEB_APP_VERSION } from "@/lib/webBuild.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { type ProviderUpdateFeedback, ProviderUpdatesGroup } from "./ProviderUpdatesGroup.tsx";
import { DesktopUpdateControl, UpdateRowTitle, WebUpdateControl } from "./UpdateControls.tsx";

const updateApi = createScuttleUpdateApi();
let cachedUpdateOverview: UpdateOverview | null = null;

export function UpdatesSection() {
  const { refreshWorkspace } = useWorkspaceActions();
  const desktopBridge = getDesktopBridge();
  const isDesktop = desktopBridge !== null;

  const [overview, setOverview] = useState<UpdateOverview | null>(() => cachedUpdateOverview);
  const [desktopState, setDesktopState] = useState<DesktopUpdateState | null>(null);
  const [loading, setLoading] = useState(() => cachedUpdateOverview === null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [desktopBusy, setDesktopBusy] = useState(false);
  const [webBusy, setWebBusy] = useState(false);
  const [webNotice, setWebNotice] = useState<string | null>(null);
  const [checkingProviderIds, setCheckingProviderIds] = useState<ReadonlySet<string>>(new Set());
  const [updatingProviderIds, setUpdatingProviderIds] = useState<ReadonlySet<string>>(new Set());
  const [providerMessages, setProviderMessages] = useState<
    Readonly<Record<string, ProviderUpdateFeedback>>
  >({});
  const [error, setError] = useState<string | null>(null);

  const loadOverview = async (refresh = false, silent = false) => {
    if (refresh) setCheckingAll(true);
    else if (!silent) setLoading(true);
    setError(null);
    try {
      const next = refresh
        ? await updateApi.checkAll({ clientBuildId: WEB_APP_BUILD_ID })
        : await updateApi.getOverview({ clientBuildId: WEB_APP_BUILD_ID });
      cachedUpdateOverview = next;
      setOverview(next);
    } catch (err) {
      if (cachedUpdateOverview === null || !silent) {
        setError(describeApiError(err, "Failed to check for updates."));
      }
    } finally {
      setLoading(false);
      setCheckingAll(false);
    }
  };

  useEffect(() => {
    void loadOverview(false, cachedUpdateOverview !== null);
  }, []);

  useEffect(() => {
    if (!desktopBridge?.onUpdateStateChange) return;
    let active = true;
    const unsubscribe = desktopBridge.onUpdateStateChange((next) => {
      if (active) setDesktopState(next);
    });
    if (desktopBridge.getUpdateState) {
      void desktopBridge.getUpdateState().then((next) => {
        if (active) setDesktopState(next);
      });
    }
    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktopBridge]);

  const runDesktopAction = async (action: () => Promise<DesktopUpdateState>, fallback: string) => {
    setDesktopBusy(true);
    try {
      setDesktopState(await action());
    } catch (err) {
      setError(describeApiError(err, fallback));
    } finally {
      setDesktopBusy(false);
    }
  };

  const checkDesktop = async () => {
    const check = desktopBridge?.checkForDesktopUpdate;
    if (!check) {
      await loadOverview(true);
      return;
    }
    await runDesktopAction(check, "Failed to check desktop updates.");
  };

  const downloadDesktop = async () => {
    const download = desktopBridge?.downloadDesktopUpdate;
    if (!download) return;
    await runDesktopAction(download, "Failed to download desktop update.");
  };

  const applyDesktop = async () => {
    if (!desktopBridge?.applyDesktopUpdate) return;
    setDesktopBusy(true);
    try {
      await desktopBridge.applyDesktopUpdate();
    } catch (err) {
      setError(describeApiError(err, "Failed to apply desktop update."));
      setDesktopBusy(false);
    }
  };

  const checkAll = async () => {
    setCheckingAll(true);
    setWebNotice(null);
    try {
      await Promise.all([
        loadOverview(true),
        desktopBridge?.checkForDesktopUpdate
          ? desktopBridge.checkForDesktopUpdate().then((next) => setDesktopState(next))
          : Promise.resolve(),
      ]);
    } finally {
      setCheckingAll(false);
    }
  };

  const applyWeb = async () => {
    if (overview?.web.status === "reload-required") {
      window.location.reload();
      return;
    }
    setWebBusy(true);
    setWebNotice(null);
    setError(null);
    try {
      const result = await updateApi.applyWebUpdate();
      setWebNotice(result.message);
      await loadOverview(false);
      if (result.reloadRequired) {
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                web: {
                  ...prev.web,
                  status: "reload-required",
                  canSelfUpdate: true,
                  message: result.message,
                },
              }
            : prev,
        );
      }
    } catch (err) {
      setError(describeApiError(err, "Failed to update web app."));
    } finally {
      setWebBusy(false);
    }
  };

  const replaceProvider = (providerId: string, status: ProviderUpdateStatus) =>
    setOverview((prev) =>
      prev
        ? {
            ...prev,
            providers: prev.providers.map((item) =>
              item.providerId === providerId ? status : item,
            ),
          }
        : prev,
    );

  const setProviderMessage = (providerId: string, feedback: ProviderUpdateFeedback) =>
    setProviderMessages((prev) => ({ ...prev, [providerId]: feedback }));

  const runProviderAction = async (
    providerId: string,
    setPendingIds: Dispatch<SetStateAction<ReadonlySet<string>>>,
    action: () => Promise<void>,
    fallback: string,
  ) => {
    setPendingIds((prev) => new Set(prev).add(providerId));
    setProviderMessages(({ [providerId]: _cleared, ...rest }) => rest);
    try {
      await action();
    } catch (err) {
      setProviderMessage(providerId, { tone: "error", text: describeApiError(err, fallback) });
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
      setCheckingProviderIds,
      async () => replaceProvider(providerId, await updateApi.checkProvider(providerId)),
      "Update check failed.",
    );

  const updateSingleProvider = (providerId: string) =>
    runProviderAction(
      providerId,
      setUpdatingProviderIds,
      async () => {
        const result = await updateApi.applyProviderUpdate(providerId);
        setProviderMessage(providerId, { tone: "ok", text: result.message });
        if (result.providerStatus) replaceProvider(providerId, result.providerStatus);
        await refreshWorkspace();
      },
      "Provider update failed.",
    );

  const desktopVersion =
    desktopState?.currentVersion ??
    desktopBridge?.info?.appVersion ??
    overview?.desktop.currentVersion ??
    WEB_APP_VERSION;
  const desktopStatus = desktopState?.status ?? overview?.desktop.status ?? "idle";
  const desktopLatest = desktopState?.latestVersion ?? overview?.desktop.latestVersion;
  const desktopReleaseUrl = desktopState?.releaseUrl ?? overview?.desktop.releaseUrl;
  const desktopMessage = desktopState?.message ?? overview?.desktop.message;
  const desktopProgress = desktopState?.progress;
  const webStatus = overview?.web;

  return (
    <>
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={checkingAll || loading}
          onClick={() => void checkAll()}
        >
          <Icon icon={RefreshIcon} className={cn((checkingAll || loading) && "animate-spin")} />
          Check all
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

      <SettingsGroup
        title="Desktop app"
        action={
          <Button
            variant="ghost"
            size="sm"
            disabled={desktopBusy || desktopStatus === "checking"}
            onClick={() => void checkDesktop()}
          >
            <Icon
              icon={RefreshIcon}
              className={cn((desktopBusy || desktopStatus === "checking") && "animate-spin")}
            />
            Check
          </Button>
        }
      >
        <SettingsRow
          title={
            <UpdateRowTitle
              name={isDesktop ? "Scuttle Desktop" : "Scuttle Desktop (browser mode)"}
              version={desktopVersion}
              tag={desktopState?.channel || undefined}
            />
          }
          description={desktopMessage}
          control={
            <div className="flex items-center gap-2">
              <DesktopUpdateControl
                status={desktopStatus}
                progress={desktopProgress}
                latestVersion={desktopLatest}
                releaseUrl={desktopReleaseUrl}
                canDownload={isDesktop && desktopState?.canAutoUpdate === true}
                busy={desktopBusy}
                onApply={() => void applyDesktop()}
                onDownload={() => void downloadDesktop()}
              />
            </div>
          }
        />
        {desktopStatus === "downloading" && desktopProgress !== undefined && (
          <div className="px-4 py-2.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-fg/10">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-200"
                style={{ width: `${desktopProgress}%` }}
              />
            </div>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup
        title="Web app"
        action={
          <Button
            variant="ghost"
            size="sm"
            disabled={checkingAll || webBusy}
            onClick={() => void loadOverview(true)}
          >
            <Icon icon={RefreshIcon} className={cn(checkingAll && "animate-spin")} />
            Check
          </Button>
        }
      >
        <SettingsRow
          title={
            <UpdateRowTitle
              name="Scuttle Web"
              version={webStatus?.currentVersion ?? WEB_APP_VERSION}
              tag={
                webStatus?.source === "git-checkout"
                  ? "git"
                  : webStatus?.source === "github-release"
                    ? "release"
                    : WEB_APP_BUILD_ID
              }
            />
          }
          description={webNotice ?? webStatus?.message}
          control={
            <div className="flex items-center gap-2">
              <WebUpdateControl
                status={webStatus}
                loading={loading}
                busy={webBusy}
                onApply={() => void applyWeb()}
              />
            </div>
          }
        />
      </SettingsGroup>

      <ProviderUpdatesGroup
        providers={overview?.providers ?? null}
        loading={loading}
        checkingIds={checkingProviderIds}
        updatingIds={updatingProviderIds}
        messages={providerMessages}
        onCheckProvider={(id) => void checkSingleProvider(id)}
        onUpdateProvider={(id) => void updateSingleProvider(id)}
      />
    </>
  );
}
