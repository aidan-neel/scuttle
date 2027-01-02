import * as NodeFS from "node:fs";
import type { ScannedBucket } from "./jsonlTypes.ts";

export const CHECKPOINT_VERSION = "1";
export const FINGERPRINT_BYTES = 256;

const WINDOWS_EPOCH_FILETIME = 116_444_736_000_000_000n;

export interface ClaudeDedupEntry {
  readonly model: string;
  readonly bucketHour: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly cacheCreation1hTokens?: number;
  readonly costUsd: number;
}

export interface CodexCumulative {
  readonly input: number;
  readonly cached: number;
  readonly cacheWrite: number;
  readonly output: number;
}

export type CheckpointState =
  | {
      readonly kind: "claude";
      readonly fallbackSeq: number;
      readonly dedup: Map<string, ClaudeDedupEntry>;
    }
  | {
      readonly kind: "codex";
      readonly currentModel: string;
      readonly prev: CodexCumulative;
      readonly buckets: Map<string, ScannedBucket>;
    };

export interface ScanCheckpoint {
  readonly provider: "claude" | "codex";
  readonly identity: string;
  readonly offset: number;
  readonly fileSize: number;
  readonly mtimeNs: bigint;
  readonly fingerprint: string;
  readonly sessionId: string;
  readonly state: CheckpointState;
}

export interface FileStamp {
  readonly identity: string;
  readonly size: number;
  readonly mtimeNs: bigint;
}

const encodeComponent = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const decodeComponent = (value: string): string | null => {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

const isDigits = (value: string): boolean => /^\d+$/.test(value);

const parseUint = (value: string): number | null => {
  if (!isDigits(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

const parseCost = (value: string): number | null => {
  if (value.length === 0) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

const formatCost = (value: number): string => (value === 0 ? "0" : String(value));

export const fingerprintBytes = (bytes: Uint8Array): string => {
  let hash = 0xcbf2_9ce4_8422_2325n;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * 0x0000_0100_0000_01b3n) & 0xffff_ffff_ffff_ffffn;
  }
  return hash.toString(16).padStart(16, "0");
};

export const fingerprintPrefix = (path: string, maxBytes: number): string | null => {
  const limit = Math.min(FINGERPRINT_BYTES, Math.max(0, Math.floor(maxBytes)));
  let fd: number;
  try {
    fd = NodeFS.openSync(path, "r");
  } catch {
    return null;
  }
  try {
    if (limit === 0) return fingerprintBytes(new Uint8Array(0));
    const buffer = Buffer.allocUnsafe(limit);
    let filled = 0;
    while (filled < limit) {
      const read = NodeFS.readSync(fd, buffer, filled, limit - filled, filled);
      if (read <= 0) break;
      filled += read;
    }
    return fingerprintBytes(buffer.subarray(0, filled));
  } catch {
    return null;
  } finally {
    NodeFS.closeSync(fd);
  }
};

export const readByteAt = (path: string, position: number): number | null => {
  let fd: number;
  try {
    fd = NodeFS.openSync(path, "r");
  } catch {
    return null;
  }
  try {
    const buffer = Buffer.allocUnsafe(1);
    const read = NodeFS.readSync(fd, buffer, 0, 1, position);
    return read === 1 ? buffer[0]! : null;
  } catch {
    return null;
  } finally {
    NodeFS.closeSync(fd);
  }
};

export const statFileStamp = (path: string): FileStamp | null => {
  try {
    const stat = NodeFS.statSync(path, { bigint: true });
    const identity =
      process.platform === "win32"
        ? (stat.birthtimeNs / 100n + WINDOWS_EPOCH_FILETIME).toString()
        : `${stat.dev}:${stat.ino}`;
    return { identity, size: Number(stat.size), mtimeNs: stat.mtimeNs };
  } catch {
    return null;
  }
};

const encodeEntryFields = (parts: ReadonlyArray<string | number>): string =>
  parts.map((part) => (typeof part === "number" ? String(part) : encodeComponent(part))).join("|");

export const encodeCheckpoint = (checkpoint: ScanCheckpoint): string => {
  const fields: string[] = [
    `v=${CHECKPOINT_VERSION}`,
    `p=${checkpoint.provider}`,
    `id=${encodeComponent(checkpoint.identity)}`,
    `off=${checkpoint.offset}`,
    `sz=${checkpoint.fileSize}`,
    `mt=${checkpoint.mtimeNs.toString()}`,
    `fp=${encodeComponent(checkpoint.fingerprint)}`,
    `sid=${encodeComponent(checkpoint.sessionId)}`,
  ];
  const { state } = checkpoint;
  if (state.kind === "claude") {
    fields.push(`fs=${state.fallbackSeq}`);
    const keys = [...state.dedup.keys()].sort();
    for (const key of keys) {
      const entry = state.dedup.get(key)!;
      fields.push(
        `d=${encodeEntryFields([
          key,
          entry.model,
          entry.bucketHour,
          entry.inputTokens,
          entry.outputTokens,
          entry.cacheReadTokens,
          entry.cacheWriteTokens,
          formatCost(entry.costUsd),
          entry.cacheCreation1hTokens ?? 0,
        ])}`,
      );
    }
  } else {
    fields.push(`cm=${encodeComponent(state.currentModel)}`);
    fields.push(`pi=${state.prev.input}`);
    fields.push(`pc=${state.prev.cached}`);
    fields.push(`px=${state.prev.cacheWrite}`);
    fields.push(`po=${state.prev.output}`);
    const entries = [...state.buckets.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [, bucket] of entries) {
      fields.push(
        `b=${encodeEntryFields([
          bucket.model,
          bucket.bucketHour,
          bucket.inputTokens,
          bucket.outputTokens,
          bucket.cacheReadTokens,
          bucket.cacheWriteTokens,
          formatCost(bucket.costUsd),
        ])}`,
      );
    }
  }
  return fields.join("&");
};

interface ParsedEntry {
  readonly strings: ReadonlyArray<string>;
  readonly ints: ReadonlyArray<number>;
  readonly costUsd: number;
}

const parseEntryFields = (raw: string, stringCount: number): ParsedEntry | null => {
  const parts = raw.split("|");
  if (parts.length !== stringCount + 5 && !(stringCount === 3 && parts.length === stringCount + 6))
    return null;
  const strings: string[] = [];
  for (let index = 0; index < stringCount; index += 1) {
    const decoded = decodeComponent(parts[index]!);
    if (decoded === null) return null;
    strings.push(decoded);
  }
  const ints: number[] = [];
  for (let index = 0; index < 4; index += 1) {
    const value = parseUint(parts[stringCount + index]!);
    if (value === null) return null;
    ints.push(value);
  }
  const costUsd = parseCost(parts[stringCount + 4]!);
  if (costUsd === null) return null;
  const hourly = parseUint(parts[stringCount + 5] ?? "0");
  if (hourly === null) return null;
  ints.push(hourly);
  return { strings, ints, costUsd };
};

export const parseCheckpoint = (raw: string): ScanCheckpoint | null => {
  if (raw.length === 0) return null;
  const singles = new Map<string, string>();
  const dedupEntries: ParsedEntry[] = [];
  const bucketEntries: ParsedEntry[] = [];
  for (const pair of raw.split("&")) {
    if (pair.length === 0) continue;
    const eq = pair.indexOf("=");
    if (eq <= 0) return null;
    const key = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    if (key === "d" || key === "b") {
      const parsed = parseEntryFields(value, key === "d" ? 3 : 2);
      if (parsed === null) return null;
      if (key === "d") dedupEntries.push(parsed);
      else bucketEntries.push(parsed);
      continue;
    }
    if (singles.has(key)) return null;
    singles.set(key, value);
  }
  if (singles.get("v") !== CHECKPOINT_VERSION) return null;
  const providerRaw = singles.get("p");
  if (providerRaw !== "claude" && providerRaw !== "codex") return null;
  const identity = decodeComponent(singles.get("id") ?? "");
  const fingerprint = decodeComponent(singles.get("fp") ?? "");
  const sessionId = decodeComponent(singles.get("sid") ?? "");
  if (identity === null || fingerprint === null || sessionId === null) return null;
  const offset = parseUint(singles.get("off") ?? "");
  const fileSize = parseUint(singles.get("sz") ?? "");
  const mtRaw = singles.get("mt") ?? "";
  if (offset === null || fileSize === null || !isDigits(mtRaw)) return null;
  let mtimeNs: bigint;
  try {
    mtimeNs = BigInt(mtRaw);
  } catch {
    return null;
  }

  let state: CheckpointState;
  if (providerRaw === "claude") {
    const fallbackSeq = parseUint(singles.get("fs") ?? "");
    if (fallbackSeq === null) return null;
    const dedup = new Map<string, ClaudeDedupEntry>();
    for (const entry of dedupEntries) {
      const key = entry.strings[0]!;
      if (dedup.has(key)) return null;
      dedup.set(key, {
        model: entry.strings[1]!,
        bucketHour: entry.strings[2]!,
        inputTokens: entry.ints[0]!,
        outputTokens: entry.ints[1]!,
        cacheReadTokens: entry.ints[2]!,
        cacheWriteTokens: entry.ints[3]!,
        ...(entry.ints[4] ? { cacheCreation1hTokens: entry.ints[4] } : {}),
        costUsd: entry.costUsd,
      });
    }
    state = { kind: "claude", fallbackSeq, dedup };
  } else {
    const currentModel = decodeComponent(singles.get("cm") ?? "");
    const pi = parseUint(singles.get("pi") ?? "");
    const pc = parseUint(singles.get("pc") ?? "");
    const px = parseUint(singles.get("px") ?? "");
    const po = parseUint(singles.get("po") ?? "");
    if (currentModel === null || pi === null || pc === null || px === null || po === null) {
      return null;
    }
    const buckets = new Map<string, ScannedBucket>();
    for (const entry of bucketEntries) {
      const model = entry.strings[0]!;
      const bucketHour = entry.strings[1]!;
      const key = `${model}\0${bucketHour}`;
      if (buckets.has(key)) return null;
      buckets.set(key, {
        model,
        bucketHour,
        inputTokens: entry.ints[0]!,
        outputTokens: entry.ints[1]!,
        cacheReadTokens: entry.ints[2]!,
        cacheWriteTokens: entry.ints[3]!,
        costUsd: entry.costUsd,
      });
    }
    state = {
      kind: "codex",
      currentModel,
      prev: { input: pi, cached: pc, cacheWrite: px, output: po },
      buckets,
    };
  }
  if (state.kind !== providerRaw) return null;
  return {
    provider: providerRaw,
    identity,
    offset,
    fileSize,
    mtimeNs,
    fingerprint,
    sessionId,
    state,
  };
};

export const validateCheckpoint = (
  path: string,
  provider: "claude" | "codex",
  raw: string,
  stamp: FileStamp,
): ScanCheckpoint | null => {
  const checkpoint = parseCheckpoint(raw);
  if (checkpoint === null || checkpoint.provider !== provider) return null;
  if (checkpoint.identity !== stamp.identity) return null;
  if (checkpoint.offset > checkpoint.fileSize) return null;
  if (stamp.size < checkpoint.offset || stamp.size < checkpoint.fileSize) return null;
  if (stamp.size === checkpoint.fileSize && stamp.mtimeNs !== checkpoint.mtimeNs) return null;
  if (checkpoint.offset > 0 && readByteAt(path, checkpoint.offset - 1) !== 0x0a) return null;
  const fingerprint = fingerprintPrefix(path, Math.min(FINGERPRINT_BYTES, checkpoint.offset));
  if (fingerprint === null || fingerprint !== checkpoint.fingerprint) return null;
  return checkpoint;
};
