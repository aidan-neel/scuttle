export const DEFAULT_QUIT_DRAIN_TIMEOUT_MS = 10_000;

interface BeforeQuitEvent {
  response: { readonly allow: boolean } | undefined;
}

export interface UpdateSteps {
  readonly prepare: () => Promise<void>;
  readonly apply: () => Promise<void>;
  readonly restore: () => Promise<void>;
}

export interface QuitGate {
  readonly drain: () => Promise<void>;
  readonly requestQuit: () => void;
  readonly onBeforeQuit: (event: BeforeQuitEvent) => void;
  readonly runUpdate: (steps: UpdateSteps) => Promise<void>;
}

// Electrobun's before-quit is a synchronous veto, so the gate vetoes the first quit, drains the
// backend, then asks to quit again once nothing is left running. An update apply asks for the
// same approval, so while one is being prepared other quits wait for it instead of racing it.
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
  let updating = false;
  let updateMayQuit = false;
  let quitDeferred = false;

  const withinTimeout = async (task: () => Promise<void>, label: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        options.onCleanUpError?.(new Error(`${label} took longer than ${timeoutMs}ms.`));
        resolve();
      }, timeoutMs);
    });
    const finished = task().catch((error: unknown) => {
      options.onCleanUpError?.(error);
    });

    await Promise.race([finished, timedOut]);
    clearTimeout(timer);
  };

  const drain = (): Promise<void> => {
    draining ??= withinTimeout(options.cleanUp, "Desktop cleanup").then(() => {
      drained = true;
    });

    return draining;
  };

  const requestQuit = (): void => {
    if (updating) {
      quitDeferred = true;
      return;
    }
    if (quitScheduled) return;

    quitScheduled = true;
    options.onFirstQuitRequest?.();
    void drain().then(() => options.quit());
  };

  const onBeforeQuit = (event: BeforeQuitEvent): void => {
    if (drained || updateMayQuit) return;

    event.response = { allow: false };
    requestQuit();
  };

  const runUpdate = async (steps: UpdateSteps): Promise<void> => {
    if (updating || quitScheduled) throw new Error("Scuttle is already quitting.");

    updating = true;
    options.onFirstQuitRequest?.();
    try {
      await withinTimeout(steps.prepare, "Preparing the update");
      updateMayQuit = true;
      await steps.apply();
    } catch (error) {
      updateMayQuit = false;
      await withinTimeout(steps.restore, "Restoring after a failed update");
      throw error;
    } finally {
      updateMayQuit = false;
      updating = false;
      if (quitDeferred) requestQuit();
    }
  };

  return { drain, requestQuit, onBeforeQuit, runUpdate };
};
