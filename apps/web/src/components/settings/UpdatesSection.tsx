import {
  ExternalLink as ExternalLinkIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import { createScuttleUpdateApi, describeApiError } from "@scuttle/client-runtime";
import type { DesktopUpdateState, UpdateOverview } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { cn } from "@/lib/utils";
import { WEB_APP_BUILD_ID, WEB_APP_VERSION } from "@/lib/webBuild.ts";
import { useWorkspace } from "@/lib/workspace.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import {
  type ProviderUpdateFeedback,
  ProviderUpdatesGroup,
  UpdateStatusBadge,
} from "./ProviderUpdatesGroup.tsx";

const updateApi = createScuttleUpdateApi();
let cachedUpdateOverview: UpdateOverview | null = null;

const openExternalUrl = (url: string) => {
  const bridge = getDesktopBridge();
  if (bridge !== null) {
    void bridge.openExternal(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
};

export function UpdatesSection() {
  const { refreshWorkspace } = useWorkspace();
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

  const checkDesktop = async () => {
    if (!desktopBridge?.checkForDesktopUpdate) {
      await loadOverview(true);
      return;
    }
    setDesktopBusy(true);
    try {
      setDesktopState(await desktopBridge.checkForDesktopUpdate());
    } catch (err) {
      setError(describeApiError(err, "Failed to check desktop updates."));
    } finally {
      setDesktopBusy(false);
    }
  };

  const downloadDesktop = async () => {
    if (!desktopBridge?.downloadDesktopUpdate) return;
    setDesktopBusy(true);
    try {
      setDesktopState(await desktopBridge.downloadDesktopUpdate());
    } catch (err) {
      setError(describeApiError(err, "Failed to download desktop update."));
    } finally {
      setDesktopBusy(false);
    }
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
      const res = await updateApi.applyWebUpdate();
      setWebNotice(res.message);
      await loadOverview(false);
      if (res.reloadRequired) {
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                web: {
                  ...prev.web,
                  status: "reload-required",
                  canSelfUpdate: true,
                  message: res.message,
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

  const checkSingleProvider = async (providerId: string) => {
    setCheckingProviderIds((prev) => new Set(prev).add(providerId));
    setProviderMessages((prev) => {
      const copy = { ...prev };
      delete copy[providerId];
      return copy;
    });
    try {
      const status = await updateApi.checkProvider(providerId);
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
    } catch (err) {
      setProviderMessages((prev) => ({
        ...prev,
        [providerId]: { tone: "error", text: describeApiError(err, "Update check failed.") },
      }));
    } finally {
      setCheckingProviderIds((prev) => {
        const next = new Set(prev);
        next.delete(providerId);
        return next;
      });
    }
  };

  const updateSingleProvider = async (providerId: string) => {
    setUpdatingProviderIds((prev) => new Set(prev).add(providerId));
    setProviderMessages((prev) => {
      const copy = { ...prev };
      delete copy[providerId];
      return copy;
    });
    try {
      const res = await updateApi.applyProviderUpdate(providerId);
      setProviderMessages((prev) => ({
        ...prev,
        [providerId]: { tone: "ok", text: res.message },
      }));
      if (res.providerStatus) {
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                providers: prev.providers.map((item) =>
                  item.providerId === providerId ? res.providerStatus! : item,
                ),
              }
            : prev,
        );
      }
      await refreshWorkspace();
    } catch (err) {
      setProviderMessages((prev) => ({
        ...prev,
        [providerId]: { tone: "error", text: describeApiError(err, "Provider update failed.") },
      }));
    } finally {
      setUpdatingProviderIds((prev) => {
        const next = new Set(prev);
        next.delete(providerId);
        return next;
      });
    }
  };

  const desktopVersion =
    desktopState?.currentVersion ??
    desktopBridge?.info?.appVersion ??
    overview?.desktop.currentVersion ??
    WEB_APP_VERSION;
  const desktopStatus = desktopState?.status ?? overview?.desktop.status ?? "idle";
  const desktopLatest = desktopState?.latestVersion ?? overview?.desktop.latestVersion;
  const desktopReleaseUrl = desktopState?.releaseUrl ?? overview?.desktop.releaseUrl;
  const desktopMessage = desktopState?.message ?? overview?.desktop.message;
  const desktopAuto = desktopState?.canAutoUpdate === true;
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
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{isDesktop ? "Scuttle Desktop" : "Scuttle Desktop (browser mode)"}</span>
              <span className="font-mono text-meta text-fg-muted">v{desktopVersion}</span>
              {desktopState?.channel && (
                <span className="rounded-chip bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted">
                  {desktopState.channel}
                </span>
              )}
            </span>
          }
          description={desktopMessage}
          control={
            <div className="flex items-center gap-2">
              {desktopStatus === "ready" ? (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={desktopBusy}
                  onClick={() => void applyDesktop()}
                >
                  <Icon icon={DownloadIcon} />
                  Restart to update
                </Button>
              ) : desktopStatus === "downloading" ? (
                <span className="inline-flex items-center gap-2 text-label text-fg-secondary">
                  <DotSpinner variant="working" label="Downloading desktop update" />
                  {desktopProgress !== undefined
                    ? `Downloading ${desktopProgress}%`
                    : "Downloading…"}
                </span>
              ) : desktopStatus === "available" ? (
                <>
                  {desktopLatest && <UpdateStatusBadge tone="accent" label={`v${desktopLatest}`} />}
                  {isDesktop && desktopAuto ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={desktopBusy}
                      onClick={() => void downloadDesktop()}
                    >
                      <Icon icon={DownloadIcon} />
                      Download update
                    </Button>
                  ) : desktopReleaseUrl ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openExternalUrl(desktopReleaseUrl)}
                    >
                      Download release
                      <Icon icon={ExternalLinkIcon} />
                    </Button>
                  ) : null}
                </>
              ) : desktopStatus === "error" ? (
                <UpdateStatusBadge tone="danger" label="Check failed" />
              ) : desktopStatus === "checking" ? (
                <span className="inline-flex items-center gap-2 text-label text-fg-muted">
                  <DotSpinner variant="working" label="Checking desktop updates" />
                  Checking…
                </span>
              ) : (
                <UpdateStatusBadge tone="ok" label="Up to date" />
              )}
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
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>Scuttle Web</span>
              <span className="font-mono text-meta text-fg-muted">
                v{webStatus?.currentVersion ?? WEB_APP_VERSION}
              </span>
              <span className="rounded-chip bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted">
                {webStatus?.source === "git-checkout"
                  ? "git"
                  : webStatus?.source === "github-release"
                    ? "release"
                    : WEB_APP_BUILD_ID}
              </span>
            </span>
          }
          description={webNotice ?? webStatus?.message}
          control={
            <div className="flex items-center gap-2">
              {webStatus?.status === "reload-required" ? (
                <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
                  <Icon icon={RefreshIcon} />
                  Reload web app
                </Button>
              ) : webStatus?.status === "available" ? (
                <>
                  {webStatus.commitsBehind !== undefined && webStatus.commitsBehind > 0 ? (
                    <UpdateStatusBadge tone="accent" label={`${webStatus.commitsBehind} behind`} />
                  ) : webStatus.latestVersion ? (
                    <UpdateStatusBadge tone="accent" label={`v${webStatus.latestVersion}`} />
                  ) : null}
                  {webStatus.canSelfUpdate ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={webBusy}
                      onClick={() => void applyWeb()}
                    >
                      {webBusy ? (
                        <DotSpinner variant="working" label="Updating web app" />
                      ) : (
                        <Icon icon={DownloadIcon} />
                      )}
                      {webBusy ? "Updating…" : "Update web app"}
                    </Button>
                  ) : webStatus.releaseUrl ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openExternalUrl(webStatus.releaseUrl!)}
                    >
                      View release
                      <Icon icon={ExternalLinkIcon} />
                    </Button>
                  ) : null}
                </>
              ) : loading && !webStatus ? (
                <Skeleton loading label="Checking web app">
                  <span skullet-own="" hidden />
                  <UpdateStatusBadge tone="ok" label="Up to date" />
                </Skeleton>
              ) : (
                <UpdateStatusBadge tone="ok" label="Up to date" />
              )}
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
        onOpenExternal={openExternalUrl}
      />
    </>
  );
}
