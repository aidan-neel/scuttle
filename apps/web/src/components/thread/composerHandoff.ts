const HANDOFF_LIFETIME_MS = 1500;

/** A composer surface, in viewport pixels. */
export interface SurfaceBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Where the Home composer sat when its thread was created. */
export interface ComposerHandoff {
  readonly threadId: string;
  readonly surface: SurfaceBox;
  readonly capturedAt: number;
}

let pending: ComposerHandoff | null = null;
let arrivedThreadId: string | null = null;

export const offerComposerHandoff = (
  threadId: string,
  surface: SurfaceBox,
  now = performance.now(),
): void => {
  const { left, top, width, height } = surface;
  pending = { threadId, surface: { left, top, width, height }, capturedAt: now };
  arrivedThreadId = threadId;
};

/** Keeps the no-skeleton arrival flag when an optimistic pending thread swaps to its real ID. */
export const markNewThreadArrival = (threadId: string): void => {
  arrivedThreadId = threadId;
};

export const hasPendingComposerHandoff = (now = performance.now()): boolean =>
  pending !== null && now - pending.capturedAt <= HANDOFF_LIFETIME_MS;

/** Stays true after the glide consumes the rect so background delegation checks never flash a skeleton. */
export const isNewThreadArrival = (threadId: string): boolean => arrivedThreadId === threadId;

export const clearComposerHandoff = (): void => {
  pending = null;
  arrivedThreadId = null;
};

/** Hands the box over once. Another thread's dock, or a late one, discards it. */
export const takeComposerHandoff = (
  threadId: string,
  now = performance.now(),
): ComposerHandoff | null => {
  const handoff = pending;
  pending = null;
  if (handoff === null || handoff.threadId !== threadId) return null;

  return now - handoff.capturedAt <= HANDOFF_LIFETIME_MS ? handoff : null;
};
