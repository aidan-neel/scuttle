import {
  createScuttleSelfDevApi,
  describeApiError,
  type ScuttleSelfDevApi,
} from "@scuttle/client-runtime";
import type {
  SelfDevApplyInput,
  SelfDevApplyResult,
  SelfDevStatus,
  UpdateSelfDevSettingsInput,
} from "@scuttle/contracts";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { getDesktopBridge } from "./desktopBridge.ts";
import { subscribePlatformEvents } from "./platformEvents.ts";
import {
  BACKEND_RESTART_DELAY_MS,
  LIVE_LOADED_STORAGE_KEY,
  RELOADED_GENERATION_STORAGE_KEY,
  RESTART_ATTEMPTED_STORAGE_KEY,
  decideSelfDevReload,
  hasRunningAgentTurn,
  isLiveBuildLoaded,
  pendingBackendRestartGeneration,
  shouldAckActiveBuild,
} from "./selfDevRuntimeLogic.ts";
import { WEB_APP_BUILD_ID } from "./webBuild.ts";
import { useWorkspaceSelector } from "./workspace.tsx";

export type SelfDevBusyAction = "settings" | "apply" | "revert" | "restart";

export interface SelfDevRuntimeState {
  readonly status: SelfDevStatus | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly busyAction: SelfDevBusyAction | null;
}

let cachedApi: ScuttleSelfDevApi | null = null;
let cachedApiPromise: Promise<ScuttleSelfDevApi> | null = null;

const resolveSelfDevApi = (): Promise<ScuttleSelfDevApi> => {
  if (cachedApi !== null) return Promise.resolve(cachedApi);
  if (cachedApiPromise !== null) return cachedApiPromise;

  const bridge = typeof window !== "undefined" ? getDesktopBridge() : null;
  if (bridge === null) {
    cachedApi = createScuttleSelfDevApi("");
    return Promise.resolve(cachedApi);
  }
  if (bridge.info !== undefined) {
    cachedApi = createScuttleSelfDevApi(bridge.info.serverUrl);
    return Promise.resolve(cachedApi);
  }

  cachedApiPromise = bridge.getDesktopInfo().then(
    (info) => {
      cachedApi = createScuttleSelfDevApi(info.serverUrl);
      cachedApiPromise = null;
      return cachedApi;
    },
    (cause) => {
      cachedApiPromise = null;
      throw cause;
    },
  );
  return cachedApiPromise;
};

const INITIAL_STATE: SelfDevRuntimeState = {
  status: null,
  loading: true,
  error: null,
  busyAction: null,
};
let state: SelfDevRuntimeState = INITIAL_STATE;
const listeners = new Set<() => void>();

const setState = (patch: Partial<SelfDevRuntimeState>): void => {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getSnapshot = (): SelfDevRuntimeState => state;

export const useSelfDevState = (): SelfDevRuntimeState =>
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

export const refreshSelfDevStatus = async (): Promise<void> => {
  if (state.status === null) setState({ loading: true });
  try {
    const api = await resolveSelfDevApi();
    const status = await api.getStatus();
    setState({ status, loading: false, error: null });
  } catch (err) {
    setState({
      loading: false,
      error: describeApiError(err, "Failed to load self-development status."),
    });
  }
};

export const updateSelfDevSettings = async (
  input: UpdateSelfDevSettingsInput,
): Promise<boolean> => {
  setState({ busyAction: "settings", error: null });
  try {
    const api = await resolveSelfDevApi();
    const status = await api.updateSettings(input);
    setState({ status, busyAction: null });
    return true;
  } catch (err) {
    setState({
      busyAction: null,
      error: describeApiError(err, "Failed to update self-development settings."),
    });
    return false;
  }
};

export const applySelfDev = async (
  input?: SelfDevApplyInput,
): Promise<SelfDevApplyResult | null> => {
  setState({ busyAction: "apply", error: null });
  try {
    const api = await resolveSelfDevApi();
    const result = await api.apply(input);
    setState({ status: result.status, busyAction: null });
    return result;
  } catch (err) {
    setState({
      busyAction: null,
      error: describeApiError(err, "Failed to build and apply changes."),
    });
    return null;
  }
};

export const revertSelfDev = async (): Promise<boolean> => {
  setState({ busyAction: "revert", error: null });
  try {
    const api = await resolveSelfDevApi();
    const status = await api.revert();
    setState({ status, busyAction: null });
    return true;
  } catch (err) {
    setState({
      busyAction: null,
      error: describeApiError(err, "Failed to restore the installed version."),
    });
    return false;
  }
};

export const restartSelfDevBackend = async (): Promise<boolean> => {
  const bridge = getDesktopBridge();
  if (bridge?.restartBackend === undefined) {
    setState({ error: "Restarting the backend is only available in the desktop app." });
    return false;
  }

  setState({ busyAction: "restart", error: null });
  try {
    await bridge.restartBackend();
    setState({ busyAction: null });
    return true;
  } catch (err) {
    setState({
      busyAction: null,
      error: describeApiError(err, "Failed to restart the backend."),
    });
    return false;
  }
};

const acknowledgeActiveBuild = async (generationId: string): Promise<boolean> => {
  try {
    const api = await resolveSelfDevApi();
    const status = await api.ack({ generationId });
    if (state.status?.activeBuild?.generationId === generationId) setState({ status });
    return true;
  } catch (err) {
    setState({
      error: describeApiError(err, "Failed to acknowledge the live frontend build."),
    });
    return false;
  }
};

const readSession = (key: string): string | null => {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeSession = (key: string, value: string): void => {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage failures; reload guards stay in memory for this page load.
  }
};

const removeSession = (key: string): void => {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage failures.
  }
};

export function SelfDevRuntimeController() {
  const { status } = useSelfDevState();
  const runningTurns = useWorkspaceSelector((workspace) => hasRunningAgentTurn(workspace.threads));
  const ackedGenerationRef = useRef<string | null>(null);
  const restartAttemptRef = useRef<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => void refreshSelfDevStatus(), 500);
    const unsubscribe = subscribePlatformEvents((event) => {
      if (event.kind !== "selfDev.status") return;
      clearTimeout(timer);
      setState({ status: event.status, loading: false });
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const generationId = shouldAckActiveBuild({
      status,
      webBuildId: WEB_APP_BUILD_ID,
      ackedGenerationId: ackedGenerationRef.current,
    });
    if (generationId === null) return;
    ackedGenerationRef.current = generationId;
    void acknowledgeActiveBuild(generationId).then((ok) => {
      if (!ok && ackedGenerationRef.current === generationId) {
        ackedGenerationRef.current = null;
      }
    });
  }, [status]);

  useEffect(() => {
    if (status === null) return;
    const decision = decideSelfDevReload({
      status,
      webBuildId: WEB_APP_BUILD_ID,
      reloadedGenerationId: readSession(RELOADED_GENERATION_STORAGE_KEY),
      liveLoaded: readSession(LIVE_LOADED_STORAGE_KEY) === "1",
    });
    if (decision.kind === "reload-live") {
      writeSession(RELOADED_GENERATION_STORAGE_KEY, decision.generationId);
      writeSession(LIVE_LOADED_STORAGE_KEY, "1");
      window.location.reload();
      return;
    }
    if (decision.kind === "reload-baseline") {
      removeSession(LIVE_LOADED_STORAGE_KEY);
      removeSession(RELOADED_GENERATION_STORAGE_KEY);
      window.location.reload();
      return;
    }
    if (isLiveBuildLoaded(status, WEB_APP_BUILD_ID)) {
      writeSession(LIVE_LOADED_STORAGE_KEY, "1");
    }
  }, [status]);

  useEffect(() => {
    if (status?.pendingServerBuild === null) {
      restartAttemptRef.current = null;
      removeSession(RESTART_ATTEMPTED_STORAGE_KEY);
      return;
    }

    const attemptedGenerationId =
      restartAttemptRef.current ?? readSession(RESTART_ATTEMPTED_STORAGE_KEY);
    const pendingGeneration = pendingBackendRestartGeneration({
      status,
      hasRunningTurns: runningTurns,
      canRestartBackend: getDesktopBridge()?.restartBackend !== undefined,
      attemptedGenerationId,
    });
    if (pendingGeneration === null) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const bridge = getDesktopBridge();
        if (bridge?.getRuntimeState !== undefined) {
          const runtimeState = await bridge.getRuntimeState().catch(() => null);
          if (cancelled) return;
          if (runtimeState !== null && runtimeState.activeMode !== "local") {
            restartAttemptRef.current = pendingGeneration;
            writeSession(RESTART_ATTEMPTED_STORAGE_KEY, pendingGeneration);
            return;
          }
        }
        if (cancelled) return;
        restartAttemptRef.current = pendingGeneration;
        writeSession(RESTART_ATTEMPTED_STORAGE_KEY, pendingGeneration);
        await restartSelfDevBackend();
      })();
    }, BACKEND_RESTART_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [status, runningTurns]);

  return null;
}
