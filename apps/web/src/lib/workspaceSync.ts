import type { ServerPushEvent } from "@scuttle/contracts";

const WORKSPACE_FALLBACK_DELAY_MS = 250;
const WORKSPACE_RETRY_BASE_MS = 1_000;
const WORKSPACE_RETRY_MAX_MS = 8_000;
const WORKSPACE_MAX_BUFFERED_EVENTS = 500;

interface WorkspaceSyncOptions {
  readonly fetchWorkspace: (options?: { readonly allowPrefetch?: boolean }) => Promise<boolean>;
  readonly onDispatchBatch: (events: ReadonlyArray<ServerPushEvent>) => void;
  /** Events were lost, and from now on none are, so whatever they changed must be fetched again. */
  readonly onEventsMissed?: () => void;
  readonly startImmediately?: boolean;
  readonly fallbackDelayMs?: number;
  readonly retryBaseMs?: number;
  readonly retryMaxMs?: number;
  readonly maxBufferedEvents?: number;
}

export interface WorkspaceSyncController {
  readonly start: () => void;
  readonly handleWsOpen: (info: { readonly isReconnect: boolean }) => void;
  readonly handleWsEvents: (events: ReadonlyArray<ServerPushEvent>) => void;
  readonly refresh: () => Promise<void>;
  readonly dispose: () => void;
}

export const createWorkspaceSync = (options: WorkspaceSyncOptions): WorkspaceSyncController => {
  const fallbackDelayMs = options.fallbackDelayMs ?? WORKSPACE_FALLBACK_DELAY_MS;
  const retryBaseMs = options.retryBaseMs ?? WORKSPACE_RETRY_BASE_MS;
  const retryMaxMs = options.retryMaxMs ?? WORKSPACE_RETRY_MAX_MS;
  const maxBufferedEvents = options.maxBufferedEvents ?? WORKSPACE_MAX_BUFFERED_EVENTS;

  let disposed = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let fetchInFlight = false;
  let hasLoadedOnce = false;
  let loadedAfterWsOpen = false;
  let wsOpened = false;
  let pendingRefresh = false;
  let pendingFromWsOpen = false;
  let retryAttempt = 0;
  let bufferedEvents: Array<ServerPushEvent> = [];
  let bufferOverflowedDuringFetch = false;
  let missedEvents = false;
  let waiters: Array<() => void> = [];

  const needsRetry = () => !hasLoadedOnce || missedEvents || (wsOpened && !loadedAfterWsOpen);

  const clearFallbackTimer = () => {
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const resolveWaiters = () => {
    if (waiters.length === 0) return;
    const toResolve = waiters;
    waiters = [];
    for (const resolve of toResolve) {
      resolve();
    }
  };

  const drainBuffered = () => {
    if (bufferedEvents.length === 0) return;
    const drained = bufferedEvents;
    bufferedEvents = [];
    options.onDispatchBatch(drained);
  };

  const scheduleRetry = () => {
    if (disposed || !needsRetry() || retryTimer !== null) return;
    const delayMs = Math.min(retryMaxMs, retryBaseMs * 2 ** Math.min(retryAttempt, 4));
    retryAttempt += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (disposed || !needsRetry()) return;
      void runLoad(wsOpened);
    }, delayMs);
  };

  const runLoad = async (fromWsOpen: boolean): Promise<void> => {
    if (disposed) {
      resolveWaiters();
      return;
    }
    if (fetchInFlight) {
      pendingRefresh = true;
      if (fromWsOpen) pendingFromWsOpen = true;
      return;
    }

    clearRetryTimer();
    fetchInFlight = true;
    bufferedEvents = [];
    bufferOverflowedDuringFetch = false;
    if (missedEvents) {
      missedEvents = false;
      options.onEventsMissed?.();
    }

    let needsOverflowRefresh = false;
    try {
      const ok = await options.fetchWorkspace({ allowPrefetch: !fromWsOpen });
      if (disposed) return;
      if (ok) {
        clearFallbackTimer();
        clearRetryTimer();
        retryAttempt = 0;
        hasLoadedOnce = true;
        if (fromWsOpen) {
          loadedAfterWsOpen = true;
        }
        if (bufferOverflowedDuringFetch) {
          bufferedEvents = [];
          bufferOverflowedDuringFetch = false;
          needsOverflowRefresh = true;
        } else {
          drainBuffered();
        }
      } else {
        if (hasLoadedOnce && !bufferOverflowedDuringFetch) {
          drainBuffered();
        } else {
          missedEvents ||= bufferedEvents.length > 0;
          bufferedEvents = [];
        }
        bufferOverflowedDuringFetch = false;
        if (needsRetry()) {
          scheduleRetry();
        }
      }
    } finally {
      fetchInFlight = false;
      if (!disposed && (pendingRefresh || needsOverflowRefresh)) {
        const nextFromWsOpen = pendingFromWsOpen || wsOpened;
        pendingRefresh = false;
        pendingFromWsOpen = false;
        void runLoad(nextFromWsOpen);
      } else {
        resolveWaiters();
      }
    }
  };

  return {
    start: () => {
      if (disposed || hasLoadedOnce || fetchInFlight || fallbackTimer !== null) return;
      if (options.startImmediately === true) {
        void runLoad(wsOpened);
        return;
      }
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (disposed || hasLoadedOnce || fetchInFlight) return;
        void runLoad(wsOpened);
      }, fallbackDelayMs);
    },
    handleWsOpen: ({ isReconnect }) => {
      if (disposed) return;
      wsOpened = true;
      clearFallbackTimer();
      clearRetryTimer();
      if (isReconnect) loadedAfterWsOpen = false;
      if (!loadedAfterWsOpen) {
        void runLoad(true);
      }
    },
    handleWsEvents: (events) => {
      if (disposed || events.length === 0) return;
      if (fetchInFlight) {
        if (bufferOverflowedDuringFetch) return;
        if (bufferedEvents.length + events.length > maxBufferedEvents) {
          bufferedEvents = [];
          bufferOverflowedDuringFetch = true;
          missedEvents = true;
          return;
        }
        bufferedEvents.push(...events);
        return;
      }
      if (hasLoadedOnce) {
        options.onDispatchBatch(events);
      } else {
        missedEvents = true;
      }
    },
    refresh: () => {
      if (disposed) return Promise.resolve();
      return new Promise<void>((resolve) => {
        waiters.push(resolve);
        void runLoad(wsOpened);
      });
    },
    dispose: () => {
      disposed = true;
      clearFallbackTimer();
      clearRetryTimer();
      bufferedEvents = [];
      bufferOverflowedDuringFetch = false;
      resolveWaiters();
    },
  };
};
