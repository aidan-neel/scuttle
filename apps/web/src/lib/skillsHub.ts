import {
  createScuttleSkillsHubApi,
  createScuttleSkillSourcesApi,
  describeApiError,
} from "@scuttle/client-runtime";
import type {
  SkillEditorSession,
  SkillsHubStatus,
  SkillsHubSyncResult,
  SkillsInvocationReport,
  UpdateSkillsHubConfigInput,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";

export type SkillsHubView =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly status: SkillsHubStatus }
  | { readonly kind: "error"; readonly message: string };

const hubApi = createScuttleSkillsHubApi();
const sourcesApi = createScuttleSkillSourcesApi();

export function useSkillsHub() {
  const [view, setView] = useState<SkillsHubView>({ kind: "loading" });
  const [invocations, setInvocations] = useState<SkillsInvocationReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const [status, report] = await Promise.all([
        hubApi.getStatus(),
        hubApi.getInvocations().catch(() => null),
      ]);
      setView({ kind: "ready", status });
      if (report !== null) setInvocations(report);
      return status;
    } catch (cause: unknown) {
      const message = describeApiError(cause, "Could not load the Central Skills Hub.");
      setView({ kind: "error", message });
      return null;
    }
  };

  useEffect(() => {
    let live = true;
    hubApi.getStatus().then(
      (status) => {
        if (live) setView({ kind: "ready", status });
      },
      (cause: unknown) => {
        if (live) {
          setView({
            kind: "error",
            message: describeApiError(cause, "Could not load the Central Skills Hub."),
          });
        }
      },
    );
    hubApi.getInvocations().then(
      (report) => {
        if (live) setInvocations(report);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  const updateConfig = async (input: UpdateSkillsHubConfigInput): Promise<boolean> => {
    setBusy(true);
    setActionError(null);
    try {
      const status = await hubApi.updateConfig(input);
      setView({ kind: "ready", status });
      return true;
    } catch (cause: unknown) {
      setActionError(describeApiError(cause, "Could not save Central Skills Hub settings."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const sync = async (force = false): Promise<SkillsHubSyncResult | null> => {
    setBusy(true);
    setActionError(null);
    setLastSyncSummary(null);
    try {
      const result = await hubApi.sync({ force });
      setView({ kind: "ready", status: result.status });
      const parts: string[] = [];
      if (result.added > 0) parts.push(`${result.added} added`);
      if (result.updated > 0) parts.push(`${result.updated} updated`);
      if (result.skippedConflicts.length > 0) {
        parts.push(`${result.skippedConflicts.length} skipped (local conflict)`);
      }
      if (result.syncedHarnesses > 0) {
        parts.push(`${result.syncedHarnesses} harnesses linked`);
      }
      setLastSyncSummary(parts.length > 0 ? parts.join(", ") : "Everything is up to date.");
      return result;
    } catch (cause: unknown) {
      setActionError(describeApiError(cause, "Could not sync skills."));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const updateStandardsSync = async (enabled: boolean): Promise<boolean> => {
    setBusy(true);
    setActionError(null);
    setLastSyncSummary(null);
    try {
      const status = await hubApi.updateStandardsSync({ enabled });
      setView({ kind: "ready", status });
      return true;
    } catch (cause: unknown) {
      setActionError(describeApiError(cause, "Could not change instruction syncing."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const syncHarnesses = async (): Promise<boolean> => {
    setBusy(true);
    setActionError(null);
    setLastSyncSummary(null);
    try {
      const status = await hubApi.syncHarnesses();
      setView({ kind: "ready", status });
      setLastSyncSummary("Local harnesses synced.");
      return true;
    } catch (cause: unknown) {
      setActionError(describeApiError(cause, "Could not sync local harnesses."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const rescan = async (): Promise<void> => {
    setBusy(true);
    setActionError(null);
    try {
      await sourcesApi.rescan();
      await refresh();
    } catch (cause: unknown) {
      setActionError(describeApiError(cause, "Could not rescan skills."));
    } finally {
      setBusy(false);
    }
  };

  const saveSkillFile = async (id: string, content: string, file?: string) => {
    const detail = await hubApi.saveSkillFile(id, {
      content,
      ...(file !== undefined ? { file } : {}),
    });
    await refresh();
    return detail;
  };

  const deleteSkill = async (id: string) => {
    setBusy(true);
    setActionError(null);
    try {
      const status = await hubApi.deleteSkill(id);
      setView({ kind: "ready", status });
      return true;
    } catch (cause: unknown) {
      setActionError(describeApiError(cause, "Could not remove the skill."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const getRawSkillFile = (id: string, file?: string) => hubApi.getRawSkillFile(id, file);

  const ensureEditorSession = (): Promise<SkillEditorSession> => hubApi.ensureEditorSession();

  return {
    view,
    invocations,
    busy,
    actionError,
    lastSyncSummary,
    refresh,
    updateConfig,
    sync,
    updateStandardsSync,
    syncHarnesses,
    rescan,
    saveSkillFile,
    deleteSkill,
    getRawSkillFile,
    ensureEditorSession,
  };
}
