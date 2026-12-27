export interface RestartPolicy {
  readonly delaysMs: ReadonlyArray<number>;
  readonly stableAfterMs: number;
}

export const DEFAULT_RESTART_POLICY: RestartPolicy = {
  delaysMs: [1_000, 5_000, 15_000],
  stableAfterMs: 5 * 60_000,
};

export interface CrashHistory {
  /** False until the server has answered once, so a command that never worked is not retried. */
  readonly provedWorking: boolean;
  readonly restartsUsed: number;
  readonly uptimeMs: number;
}

export type RestartPlan =
  | { readonly kind: "retry"; readonly delayMs: number; readonly attempt: number }
  | { readonly kind: "give-up"; readonly restartsUsed: number };

/** Every crash spends one restart, and only a long healthy run earns them back. */
export const planRestart = (policy: RestartPolicy, crash: CrashHistory): RestartPlan => {
  const used = crash.uptimeMs >= policy.stableAfterMs ? 0 : crash.restartsUsed;
  const delayMs = policy.delaysMs[used];
  if (!crash.provedWorking || delayMs === undefined) return { kind: "give-up", restartsUsed: used };

  return { kind: "retry", delayMs, attempt: used + 1 };
};
