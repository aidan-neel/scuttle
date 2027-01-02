import type { ProviderKind } from "@scuttle/contracts";

export interface ScannedBucket {
  readonly model: string;
  readonly bucketHour: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly cacheCreation1hTokens?: number;
  readonly costUsd: number;
}

export interface ScannedFileUsage {
  readonly sourceKey: string;
  readonly providerKind: ProviderKind;
  readonly sessionId: string;
  readonly mtimeMs: number;
  readonly sizeBytes: number;
  readonly buckets: ReadonlyArray<ScannedBucket>;
}

export interface ScannedJsonlFileUsage extends ScannedFileUsage {
  readonly checkpoint: string;
}

export interface JsonlScanJob {
  readonly providerKind: "claude" | "codex";
  readonly path: string;
  readonly mtimeMs: number;
  readonly sizeBytes: number;
  readonly checkpoint?: string | null;
}

export type MutableBucket = { -readonly [K in keyof ScannedBucket]: ScannedBucket[K] };

export type BucketMap = Map<string, MutableBucket>;

/** Sums usage into one bucket per model and UTC hour. */
export const addToBucket = (buckets: BucketMap, entry: ScannedBucket): void => {
  const key = `${entry.model}\0${entry.bucketHour}`;
  const existing = buckets.get(key);
  if (!existing) {
    buckets.set(key, { ...entry });
    return;
  }
  existing.inputTokens += entry.inputTokens;
  existing.outputTokens += entry.outputTokens;
  existing.cacheReadTokens += entry.cacheReadTokens;
  existing.cacheWriteTokens += entry.cacheWriteTokens;
  if (entry.cacheCreation1hTokens)
    existing.cacheCreation1hTokens =
      (existing.cacheCreation1hTokens ?? 0) + entry.cacheCreation1hTokens;
  existing.costUsd += entry.costUsd;
};

export const asNonNegInt = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;

export const asNonNegFloat = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
