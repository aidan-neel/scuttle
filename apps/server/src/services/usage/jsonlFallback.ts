import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { isRecord } from "../rowDecoders.ts";
import {
  asNonNegFloat,
  asNonNegInt,
  type JsonlScanJob,
  type ScannedBucket,
  type ScannedJsonlFileUsage,
} from "./jsonlTypes.ts";
import { scanClaudeJsonlFallback, scanCodexJsonlFallback } from "./jsonlScanners.ts";

export { addToBucket, asNonNegFloat, asNonNegInt } from "./jsonlTypes.ts";
export type {
  BucketMap,
  JsonlScanJob,
  ScannedBucket,
  ScannedFileUsage,
  ScannedJsonlFileUsage,
} from "./jsonlTypes.ts";

const fallbackSessionId = (filePath: string): string => {
  const base = NodePath.basename(filePath);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
};

const fileUsage = (
  job: JsonlScanJob,
  sessionId: string,
  buckets: ReadonlyArray<ScannedBucket>,
  checkpoint: string,
): ScannedJsonlFileUsage => ({
  sourceKey: job.path,
  providerKind: job.providerKind,
  sessionId,
  mtimeMs: job.mtimeMs,
  sizeBytes: job.sizeBytes,
  buckets,
  checkpoint,
});

const resolveNativeScannerBinary = (): string | null => {
  const envBin = process.env.SCUTTLE_NATIVE_BIN?.trim();
  if (envBin && NodeFS.existsSync(envBin)) return envBin;
  const exe = process.platform === "win32" ? "scuttle-native.exe" : "scuttle-native";
  const repoRoot = NodePath.resolve(import.meta.dir, "../../../../..");
  const candidates = [
    NodePath.join(repoRoot, "target/release", exe),
    NodePath.join(repoRoot, "target/debug", exe),
    NodePath.join(process.cwd(), "target/release", exe),
    NodePath.join(process.cwd(), "target/debug", exe),
  ];
  for (const candidate of candidates) {
    if (NodeFS.existsSync(candidate)) return candidate;
  }
  return null;
};

interface NativeLine {
  readonly path?: unknown;
  readonly provider?: unknown;
  readonly sessionId?: unknown;
  readonly buckets?: unknown;
  readonly checkpoint?: unknown;
}

const parseNativeOutput = (
  stdout: string,
  jobsByPath: ReadonlyMap<string, JsonlScanJob>,
): ReadonlyArray<ScannedJsonlFileUsage> => {
  const results: ScannedJsonlFileUsage[] = [];
  for (const line of stdout.split("\n")) {
    if (line.length === 0) continue;
    let raw: NativeLine;
    try {
      raw = JSON.parse(line) as NativeLine;
    } catch {
      continue;
    }
    if (typeof raw.path !== "string") continue;
    const job = jobsByPath.get(raw.path);
    if (!job) continue;
    if (typeof raw.checkpoint !== "string") continue;
    const sessionId =
      typeof raw.sessionId === "string" && raw.sessionId.length > 0
        ? raw.sessionId
        : fallbackSessionId(job.path);
    const buckets: ScannedBucket[] = [];
    if (Array.isArray(raw.buckets)) {
      for (const b of raw.buckets) {
        if (!isRecord(b)) continue;
        if (typeof b.model !== "string" || typeof b.hour !== "string") continue;
        buckets.push({
          model: b.model,
          bucketHour: b.hour,
          inputTokens: asNonNegInt(b.in),
          outputTokens: asNonNegInt(b.out),
          cacheReadTokens: asNonNegInt(b.cr),
          cacheWriteTokens: asNonNegInt(b.cw),
          ...(asNonNegInt(b.cw1h) ? { cacheCreation1hTokens: asNonNegInt(b.cw1h) } : {}),
          costUsd: asNonNegFloat(b.cost),
        });
      }
    }
    results.push(fileUsage(job, sessionId, buckets, raw.checkpoint));
  }
  return results;
};

export const scanJsonlBatch = async (
  jobs: ReadonlyArray<JsonlScanJob>,
  options?: { readonly disableNative?: boolean },
): Promise<ReadonlyArray<ScannedJsonlFileUsage>> => {
  if (jobs.length === 0) return [];
  const nativeBin = options?.disableNative ? null : resolveNativeScannerBinary();
  if (nativeBin !== null) {
    try {
      const stdinPayload = `${jobs
        .map((job) => {
          const checkpoint =
            typeof job.checkpoint === "string" && job.checkpoint.length > 0
              ? `\t${job.checkpoint}`
              : "";
          return `${job.providerKind}\t${job.path}${checkpoint}`;
        })
        .join("\n")}\n`;
      const proc = Bun.spawn([nativeBin, "scan-usage"], {
        stdin: new Blob([stdinPayload]),
        stdout: "pipe",
        stderr: "ignore",
        windowsHide: true,
      });
      const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      if (exitCode === 0) {
        const jobsByPath = new Map(jobs.map((j) => [j.path, j]));
        const parsed = parseNativeOutput(stdout, jobsByPath);
        if (parsed.length === jobs.length) {
          return parsed;
        }
      }
    } catch {
      // Fall back to TypeScript scanner below.
    }
  }

  const concurrency = Math.min(6, jobs.length);
  const results: ScannedJsonlFileUsage[] = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (cursor < jobs.length) {
        const job = jobs[cursor++]!;
        results.push(
          job.providerKind === "claude"
            ? await scanClaudeJsonlFallback(job)
            : await scanCodexJsonlFallback(job),
        );
      }
    }),
  );
  return results;
};
