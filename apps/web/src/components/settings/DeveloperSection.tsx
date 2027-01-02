import { Play as PlayIcon, Refresh as RefreshIcon, Undo as UndoIcon } from "@mynaui/icons-react";
import type { SelfDevApplyInput, UpdateSelfDevSettingsInput } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import {
  applySelfDev,
  refreshSelfDevStatus,
  restartSelfDevBackend,
  revertSelfDev,
  updateSelfDevSettings,
  useSelfDevState,
} from "@/lib/selfDevRuntime.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  buildRefLabel,
  ErrorBanner,
  NativeRebuildNotice,
  StatusSummaryRow,
} from "./developerSectionParts.tsx";
import { PickerRow, SettingsGroup, SettingsRow, StatusPill, SwitchRow } from "./primitives.tsx";

export function DeveloperSection() {
  const { status, loading, error, busyAction } = useSelfDevState();
  const threads = useWorkspaceSelector((workspace) => workspace.threads);
  const bridge = getDesktopBridge();
  const [targetThreadId, setTargetThreadId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  if (status === null) {
    return (
      <>
        {error !== null && <ErrorBanner message={error} />}
        <SettingsGroup title="Live self-development">
          <SettingsRow
            title="Developer runtime"
            description={
              loading
                ? "Loading self-development status…"
                : "Self-development status is unavailable."
            }
            control={
              loading ? (
                <DotSpinner variant="loading" label="Loading self-development status" />
              ) : (
                <Button variant="ghost" size="sm" onClick={() => void refreshSelfDevStatus()}>
                  <Icon icon={RefreshIcon} />
                  Retry
                </Button>
              )
            }
          />
        </SettingsGroup>
      </>
    );
  }

  const { settings, detectedProjects, activeBuild, pendingServerBuild } = status;
  const busy = busyAction !== null;
  const configuredProject =
    detectedProjects.find((project) => project.projectId === settings.projectId) ??
    detectedProjects[0] ??
    null;
  const selectedProjectValue: string = detectedProjects.some(
    (project) => project.projectId === settings.projectId,
  )
    ? (settings.projectId ?? "")
    : "";
  const projectOptions: ReadonlyArray<PickerOption<string>> = [
    ...(selectedProjectValue === "" ? [{ value: "", label: "Select repository" }] : []),
    ...detectedProjects.map((project) => ({
      value: project.projectId,
      label: `${project.name} — ${project.path}`,
    })),
  ];

  const targetProjectId = settings.projectId ?? configuredProject?.projectId ?? null;
  const scuttleThreads = threads.filter(
    (thread) =>
      targetProjectId !== null &&
      thread.projectId === targetProjectId &&
      thread.environment == null &&
      thread.remoteThreadId == null,
  );
  const selectedTargetValue = scuttleThreads.some((thread) => thread.id === targetThreadId)
    ? targetThreadId
    : "";
  const targetOptions: ReadonlyArray<PickerOption<string>> = [
    { value: "", label: "Trusted checkout" },
    ...scuttleThreads.map((thread) => ({
      value: thread.id,
      label: `${thread.title} · ${thread.branch}`,
    })),
  ];

  const showAutoRestart = status.canLiveRestartServer || bridge?.restartBackend !== undefined;
  const showStatusGroup =
    settings.enabled ||
    activeBuild !== null ||
    pendingServerBuild !== null ||
    status.lastError !== null;
  const showRestartButton = pendingServerBuild !== null && status.canLiveRestartServer;
  const showRestoreButton = activeBuild !== null || pendingServerBuild !== null;

  const setEnabled = (enabled: boolean) => {
    const firstProject = detectedProjects[0];
    const input: UpdateSelfDevSettingsInput =
      enabled && settings.projectId === null && firstProject !== undefined
        ? { enabled, projectId: firstProject.projectId }
        : { enabled };
    void updateSelfDevSettings(input);
  };

  const setProject = (value: string) => {
    if (value === "") {
      void updateSelfDevSettings({ projectId: null });
      return;
    }
    const project = detectedProjects.find((entry) => entry.projectId === value);
    if (project !== undefined) void updateSelfDevSettings({ projectId: project.projectId });
  };

  const buildAndApply = async () => {
    setNotice(null);
    const targetThread = scuttleThreads.find((thread) => thread.id === selectedTargetValue);
    let input: SelfDevApplyInput = {};
    if (targetThread !== undefined) {
      input = { threadId: targetThread.id };
    } else if (configuredProject !== null) {
      input = { cwd: configuredProject.path };
    }
    const result = await applySelfDev(input);
    if (result !== null) setNotice(result.summary);
  };

  const restartBackend = async () => {
    setNotice(null);
    const restarted = await restartSelfDevBackend();
    if (restarted) setNotice("Backend restart requested.");
  };

  const restoreInstalled = async () => {
    setNotice(null);
    const hadServerOverride =
      activeBuild?.layers.includes("server") === true || pendingServerBuild !== null;
    const reverted = await revertSelfDev();
    if (!reverted) return;
    if (hadServerOverride && bridge?.restartBackend !== undefined) {
      await restartSelfDevBackend();
    }
  };

  return (
    <>
      {error !== null && <ErrorBanner message={error} />}

      <SettingsGroup title="Live self-development">
        <SwitchRow
          title="Enable live self-development"
          description="Build and apply changes from your local Scuttle checkout while Scuttle is running."
          checked={settings.enabled}
          disabled={busy}
          onCheckedChange={setEnabled}
        />
        {detectedProjects.length === 0 ? (
          <SettingsRow
            title="Scuttle repository"
            description="Add your local Scuttle repository in Projects to enable live self-development."
          />
        ) : (
          <PickerRow
            title="Scuttle repository"
            description="The local checkout Scuttle builds and applies from."
            value={selectedProjectValue}
            options={projectOptions}
            disabled={busy}
            onValueChange={setProject}
          />
        )}
        <SwitchRow
          title="Let agents apply changes live"
          description="Instructs Scuttle agents working on your Scuttle repo to build and apply changes to this app while keeping branches and PRs intact."
          checked={settings.autoApplyAgentChanges}
          disabled={busy}
          onCheckedChange={(checked) =>
            void updateSelfDevSettings({ autoApplyAgentChanges: checked })
          }
        />
        {showAutoRestart && (
          <SwitchRow
            title="Auto-restart backend when ready"
            description="Restarts the local Scuttle server onto verified backend builds once active agent turns finish."
            checked={settings.autoRestartServer}
            disabled={busy}
            onCheckedChange={(checked) =>
              void updateSelfDevSettings({ autoRestartServer: checked })
            }
          />
        )}
      </SettingsGroup>

      {showStatusGroup && (
        <SettingsGroup
          title="Live build"
          action={
            <Button
              variant="ghost"
              size="sm"
              disabled={loading || busy}
              onClick={() => void refreshSelfDevStatus()}
            >
              <Icon icon={RefreshIcon} className={cn(loading && "motion-safe:animate-spin")} />
              Refresh
            </Button>
          }
        >
          <StatusSummaryRow status={status} />

          {pendingServerBuild !== null && (
            <SettingsRow
              title="Queued backend build"
              description={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-mono">{buildRefLabel(pendingServerBuild)}</span>
                  {pendingServerBuild.dirty && <StatusPill tone="neutral">uncommitted</StatusPill>}
                </span>
              }
              control={<StatusPill tone="neutral">Restart pending</StatusPill>}
            />
          )}

          <SettingsRow
            title="Target checkout"
            description="Build the trusted checkout or any Scuttle repository thread worktree."
            control={
              <Picker
                label="Target checkout"
                value={selectedTargetValue}
                options={targetOptions}
                disabled={busy || detectedProjects.length === 0}
                onValueChange={setTargetThreadId}
              />
            }
          />

          <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3">
            {notice !== null && <span className="mr-auto text-label text-fg-muted">{notice}</span>}
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || configuredProject === null}
              onClick={() => void buildAndApply()}
            >
              <Icon icon={PlayIcon} />
              {busyAction === "apply" ? "Building…" : "Build & apply"}
            </Button>
            {showRestartButton && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void restartBackend()}
              >
                <Icon icon={RefreshIcon} />
                {busyAction === "restart" ? "Restarting…" : "Restart backend"}
              </Button>
            )}
            {showRestoreButton && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void restoreInstalled()}
              >
                <Icon icon={UndoIcon} />
                {busyAction === "revert" ? "Restoring…" : "Restore installed version"}
              </Button>
            )}
          </div>

          {status.nativeRebuildRequired && (
            <NativeRebuildNotice files={status.nativeChangedFiles} />
          )}

          {status.lastError !== null && status.lastError.length > 0 && (
            <p role="alert" className="wrap-anywhere px-4 py-3 text-label text-danger">
              {status.lastError}
            </p>
          )}

          {status.lastBuildOutput !== null && status.lastBuildOutput.length > 0 && (
            <details className="px-4 py-3">
              <summary className="cursor-pointer text-label text-fg-secondary outline-none select-none focus-visible:shadow-focus">
                Build output
              </summary>
              <pre className="scrollbar-none mt-2 max-h-64 overflow-auto rounded-control bg-chrome shadow-raised p-3 font-mono text-meta wrap-anywhere whitespace-pre-wrap text-fg-secondary">
                {status.lastBuildOutput}
              </pre>
            </details>
          )}
        </SettingsGroup>
      )}
    </>
  );
}
