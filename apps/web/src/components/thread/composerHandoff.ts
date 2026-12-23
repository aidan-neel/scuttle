const HANDOFF_LIFETIME_MS = 1500;

/** Where the Home composer sat when its thread was created, in viewport pixels. */
export interface ComposerHandoff {
  readonly threadId: string;
  readonly centerX: number;
  readonly top: number;
  readonly capturedAt: number;
}

type SurfaceBox = Pick<DOMRect, "left" | "top" | "width">;

export const surfaceAnchor = ({ left, top, width }: SurfaceBox) => ({
  centerX: left + width / 2,
  top,
});

let pending: ComposerHandoff | null = null;
let arrivedThreadId: string | null = null;

export const offerComposerHandoff = (
  threadId: string,
  surface: SurfaceBox,
  now = performance.now(),
): void => {
  pending = { threadId, ...surfaceAnchor(surface), capturedAt: now };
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
