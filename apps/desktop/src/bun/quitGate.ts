export const DEFAULT_QUIT_DRAIN_TIMEOUT_MS = 10_000;

interface BeforeQuitEvent {
  response: { readonly allow: boolean } | undefined;
}

export interface QuitGate {
  readonly drain: () => Promise<void>;
  readonly onBeforeQuit: (event: BeforeQuitEvent) => void;
}

// Electrobun's before-quit is a synchronous veto, so the gate vetoes the first quit,
// drains the backend, then asks to quit again once nothing is left running.
export const createQuitGate = (options: {
  readonly cleanUp: () => Promise<void>;
  readonly quit: () => void;
  readonly onFirstQuitRequest?: () => void;
  readonly onCleanUpError?: (error: unknown) => void;
  readonly timeoutMs?: number;
}): QuitGate => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_QUIT_DRAIN_TIMEOUT_MS;
  let drained = false;
  let draining: Promise<void> | null = null;
  let quitScheduled = false;

  const drain = (): Promise<void> => {
    draining ??= (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          options.onCleanUpError?.(new Error(`Desktop cleanup took longer than ${timeoutMs}ms.`));
          resolve();
        }, timeoutMs);
      });
      const cleaned = options.cleanUp().catch((error: unknown) => {
        options.onCleanUpError?.(error);
      });

      await Promise.race([cleaned, timedOut]);
      clearTimeout(timer);
      drained = true;
    })();

    return draining;
  };

  const onBeforeQuit = (event: BeforeQuitEvent): void => {
    if (drained) return;

    event.response = { allow: false };
    if (quitScheduled) return;

    quitScheduled = true;
    options.onFirstQuitRequest?.();
    void drain().then(() => options.quit());
  };

  return { drain, onBeforeQuit };
};
