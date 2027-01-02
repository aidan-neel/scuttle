import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { isRecord } from "../rowDecoders.ts";
import {
  type ClaudeDedupEntry,
  type CodexCumulative,
  encodeCheckpoint,
  FINGERPRINT_BYTES,
  fingerprintBytes,
  fingerprintPrefix,
  type CheckpointState,
  statFileStamp,
  validateCheckpoint,
} from "./jsonlCheckpoint.ts";
import {
  addToBucket,
  asNonNegFloat,
  asNonNegInt,
  type BucketMap,
  type JsonlScanJob,
  type ScannedBucket,
  type ScannedJsonlFileUsage,
} from "./jsonlTypes.ts";

const bucketHourFromIso = (raw: unknown): string | null => {
  if (typeof raw !== "string" || raw.length < 13) return null;
  if (raw[4] !== "-" || raw[7] !== "-" || raw[10] !== "T") return null;
  return raw.slice(0, 13);
};

const fallbackSessionId = (filePath: string): string => {
  const base = NodePath.basename(filePath);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
};

const readCompleteLines = async (
  path: string,
  startOffset: number,
  onLine: (line: string) => void,
): Promise<number> => {
  let handle: NodeFS.promises.FileHandle;
  try {
    handle = await NodeFS.promises.open(path, "r");
  } catch {
    return startOffset;
  }
  let offset = startOffset;
  try {
    const buffer = Buffer.allocUnsafe(256 * 1024);
    let pending: Array<Buffer> = [];
    let position = startOffset;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead <= 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      let lineStart = 0;
      while (true) {
        const newline = chunk.indexOf(0x0a, lineStart);
        if (newline === -1) break;
        pending.push(chunk.subarray(lineStart, newline));
        const lineBuffer = pending.length === 1 ? pending[0]! : Buffer.concat(pending);
        pending = [];
        let text = lineBuffer.toString("utf8");
        if (text.endsWith("\r")) text = text.slice(0, -1);
        onLine(text);
        offset = position + newline + 1;
        lineStart = newline + 1;
      }
      if (lineStart < bytesRead) {
        pending.push(Buffer.from(chunk.subarray(lineStart, bytesRead)));
      }
      position += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return offset;
};

const sortBuckets = (buckets: Iterable<ScannedBucket>): ReadonlyArray<ScannedBucket> =>
  [...buckets].sort((a, b) => {
    if (a.model !== b.model) return a.model < b.model ? -1 : 1;
    if (a.bucketHour !== b.bucketHour) return a.bucketHour < b.bucketHour ? -1 : 1;
    return 0;
  });

const finalizeJsonl = (
  job: JsonlScanJob,
  sessionId: string,
  buckets: ReadonlyArray<ScannedBucket>,
  offset: number,
  provider: "claude" | "codex",
  state: CheckpointState,
): ScannedJsonlFileUsage => {
  const stamp = statFileStamp(job.path) ?? { identity: "", size: 0, mtimeNs: 0n };
  const fingerprint =
    fingerprintPrefix(job.path, Math.min(FINGERPRINT_BYTES, offset)) ??
    fingerprintBytes(new Uint8Array(0));
  const checkpoint = encodeCheckpoint({
    provider,
    identity: stamp.identity,
    offset,
    fileSize: stamp.size,
    mtimeNs: stamp.mtimeNs,
    fingerprint,
    sessionId,
    state,
  });
  return {
    sourceKey: job.path,
    providerKind: job.providerKind,
    sessionId,
    mtimeMs: job.mtimeMs,
    sizeBytes: job.sizeBytes,
    buckets,
    checkpoint,
  };
};

const applyClaudeLine = (
  line: string,
  state: { sessionId: string; fallbackSeq: number },
  dedup: Map<string, ClaudeDedupEntry>,
): void => {
  if (!line.includes('"usage"')) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return;
  }
  if (!isRecord(parsed)) return;
  const msg = isRecord(parsed.message) ? parsed.message : null;
  const usage = msg && isRecord(msg.usage) ? msg.usage : null;
  if (!msg || !usage) return;
  const model = typeof msg.model === "string" ? msg.model : "";
  if (model.length === 0 || model === "<synthetic>") return;
  const bucketHour = bucketHourFromIso(parsed.timestamp);
  if (!bucketHour) return;
  if (typeof parsed.sessionId === "string" && parsed.sessionId.length > 0) {
    state.sessionId = parsed.sessionId;
  }

  const inputTokens = asNonNegInt(usage.input_tokens);
  const outputTokens = asNonNegInt(usage.output_tokens);
  const cacheReadTokens = asNonNegInt(usage.cache_read_input_tokens);
  const writes = isRecord(usage.cache_creation) ? usage.cache_creation : undefined;
  const hour = asNonNegInt(writes?.ephemeral_1h_input_tokens);
  const short = asNonNegInt(writes?.ephemeral_5m_input_tokens);
  const cacheWriteTokens = asNonNegInt(usage.cache_creation_input_tokens ?? hour + short);
  const hourly =
    writes?.ephemeral_1h_input_tokens === undefined &&
    writes?.ephemeral_5m_input_tokens !== undefined
      ? Math.max(0, cacheWriteTokens - short)
      : Math.min(cacheWriteTokens, hour);
  if (inputTokens === 0 && outputTokens === 0 && cacheReadTokens === 0 && cacheWriteTokens === 0) {
    return;
  }

  const msgId = typeof msg.id === "string" && msg.id.length > 0 ? msg.id : null;
  const reqId =
    typeof parsed.requestId === "string" && parsed.requestId.length > 0 ? parsed.requestId : null;
  dedup.set(msgId ?? reqId ?? `seq:${++state.fallbackSeq}`, {
    model,
    bucketHour,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    ...(hourly ? { cacheCreation1hTokens: hourly } : {}),
    costUsd: asNonNegFloat(parsed.costUSD),
  });
};

const applyCodexLine = (
  line: string,
  state: { sessionId: string; currentModel: string; prev: CodexCumulative },
  buckets: BucketMap,
): void => {
  const isMeta = line.includes('"session_meta"');
  const isTurn = line.includes('"turn_context"');
  const isCount = line.includes('"token_count"');
  if (!isMeta && !isTurn && !isCount) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return;
  }
  if (!isRecord(parsed) || !isRecord(parsed.payload)) return;
  const payload = parsed.payload;

  if (isMeta && typeof payload.id === "string" && payload.id.length > 0) {
    state.sessionId = payload.id;
    return;
  }
  if (isTurn && typeof payload.model === "string" && payload.model.length > 0) {
    state.currentModel = payload.model;
    return;
  }
  if (!isCount || !isRecord(payload.info) || !isRecord(payload.info.total_token_usage)) return;
  const bucketHour = bucketHourFromIso(parsed.timestamp);
  if (!bucketHour) return;

  const total = payload.info.total_token_usage;
  const totIn = asNonNegInt(total.input_tokens);
  const totCached = asNonNegInt(total.cached_input_tokens);
  const totCw = asNonNegInt(total.cache_write_input_tokens);
  const totOut = asNonNegInt(total.output_tokens);
  const prev = state.prev;
  if (
    totIn <= prev.input &&
    totCached <= prev.cached &&
    totCw <= prev.cacheWrite &&
    totOut <= prev.output
  ) {
    return;
  }
  const deltaRawIn = Math.max(0, totIn - prev.input);
  const deltaCached = Math.max(0, totCached - prev.cached);
  const deltaCw = Math.max(0, totCw - prev.cacheWrite);
  const deltaOut = Math.max(0, totOut - prev.output);
  state.prev = {
    input: totIn,
    cached: totCached,
    cacheWrite: totCw,
    output: totOut,
  };
  addToBucket(buckets, {
    model: state.currentModel,
    bucketHour,
    inputTokens: Math.max(0, deltaRawIn - deltaCached),
    outputTokens: deltaOut,
    cacheReadTokens: deltaCached,
    cacheWriteTokens: deltaCw,
    costUsd: 0,
  });
};

export const scanClaudeJsonlFallback = async (
  job: JsonlScanJob,
): Promise<ScannedJsonlFileUsage> => {
  const initialStamp = statFileStamp(job.path);
  const rawCheckpoint =
    typeof job.checkpoint === "string" && job.checkpoint.length > 0 ? job.checkpoint : null;
  const valid =
    rawCheckpoint !== null && initialStamp !== null
      ? validateCheckpoint(job.path, "claude", rawCheckpoint, initialStamp)
      : null;
  let sessionId = fallbackSessionId(job.path);
  let fallbackSeq = 0;
  let dedup = new Map<string, ClaudeDedupEntry>();
  let offset = 0;
  let unchanged = false;
  if (valid !== null && valid.state.kind === "claude") {
    if (valid.sessionId.length > 0) sessionId = valid.sessionId;
    fallbackSeq = valid.state.fallbackSeq;
    dedup = new Map(valid.state.dedup);
    offset = valid.offset;
    unchanged =
      initialStamp !== null &&
      initialStamp.size === valid.fileSize &&
      initialStamp.mtimeNs === valid.mtimeNs;
  }
  if (!unchanged) {
    const lineState = { sessionId, fallbackSeq };
    offset = await readCompleteLines(job.path, offset, (line) => {
      applyClaudeLine(line, lineState, dedup);
    });
    sessionId = lineState.sessionId;
    fallbackSeq = lineState.fallbackSeq;
  }

  const bucketMap: BucketMap = new Map();
  for (const key of [...dedup.keys()].sort()) {
    addToBucket(bucketMap, dedup.get(key)!);
  }
  return finalizeJsonl(job, sessionId, sortBuckets(bucketMap.values()), offset, "claude", {
    kind: "claude",
    fallbackSeq,
    dedup,
  });
};

export const scanCodexJsonlFallback = async (job: JsonlScanJob): Promise<ScannedJsonlFileUsage> => {
  const initialStamp = statFileStamp(job.path);
  const rawCheckpoint =
    typeof job.checkpoint === "string" && job.checkpoint.length > 0 ? job.checkpoint : null;
  const valid =
    rawCheckpoint !== null && initialStamp !== null
      ? validateCheckpoint(job.path, "codex", rawCheckpoint, initialStamp)
      : null;
  let sessionId = fallbackSessionId(job.path);
  let currentModel = "codex";
  let prev: CodexCumulative = { input: 0, cached: 0, cacheWrite: 0, output: 0 };
  let buckets: BucketMap = new Map();
  let offset = 0;
  let unchanged = false;
  if (valid !== null && valid.state.kind === "codex") {
    if (valid.sessionId.length > 0) sessionId = valid.sessionId;
    currentModel = valid.state.currentModel;
    prev = valid.state.prev;
    buckets = new Map();
    for (const [key, bucket] of valid.state.buckets) buckets.set(key, { ...bucket });
    offset = valid.offset;
    unchanged =
      initialStamp !== null &&
      initialStamp.size === valid.fileSize &&
      initialStamp.mtimeNs === valid.mtimeNs;
  }
  if (!unchanged) {
    const lineState = { sessionId, currentModel, prev };
    offset = await readCompleteLines(job.path, offset, (line) => {
      applyCodexLine(line, lineState, buckets);
    });
    sessionId = lineState.sessionId;
    currentModel = lineState.currentModel;
    prev = lineState.prev;
  }

  return finalizeJsonl(job, sessionId, sortBuckets(buckets.values()), offset, "codex", {
    kind: "codex",
    currentModel,
    prev,
    buckets,
  });
};
