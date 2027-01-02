import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseCheckpoint } from "../../src/services/usage/jsonlCheckpoint.ts";
import {
  type JsonlScanJob,
  type ScannedBucket,
  type ScannedJsonlFileUsage,
  scanJsonlBatch,
} from "../../src/services/usage/jsonlFallback.ts";
import {
  scanClaudeJsonlFallback,
  scanCodexJsonlFallback,
} from "../../src/services/usage/jsonlScanners.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const nativeBinary = (): string | null => {
  const envBin = process.env.SCUTTLE_NATIVE_BIN?.trim();
  if (envBin && NodeFS.existsSync(envBin)) return envBin;
  const exe = process.platform === "win32" ? "scuttle-native.exe" : "scuttle-native";
  const repoRoot = NodePath.resolve(import.meta.dir, "../../../..");
  const candidates = [
    NodePath.join(repoRoot, "target/debug", exe),
    NodePath.join(repoRoot, "target/release", exe),
  ];
  return candidates.find((candidate) => NodeFS.existsSync(candidate)) ?? null;
};

const jobFor = (
  providerKind: "claude" | "codex",
  path: string,
  checkpoint: string | null = null,
): JsonlScanJob => {
  const stat = NodeFS.statSync(path);
  return {
    providerKind,
    path,
    mtimeMs: Math.floor(stat.mtimeMs),
    sizeBytes: stat.size,
    checkpoint,
  };
};

const scanFallback = (job: JsonlScanJob): Promise<ScannedJsonlFileUsage> =>
  job.providerKind === "claude" ? scanClaudeJsonlFallback(job) : scanCodexJsonlFallback(job);

const sortedBuckets = (buckets: ReadonlyArray<ScannedBucket>): ReadonlyArray<ScannedBucket> =>
  [...buckets].sort((a, b) => {
    if (a.model !== b.model) return a.model < b.model ? -1 : 1;
    if (a.bucketHour !== b.bucketHour) return a.bucketHour < b.bucketHour ? -1 : 1;
    return 0;
  });

const expectSameUsage = (actual: ScannedJsonlFileUsage, expected: ScannedJsonlFileUsage): void => {
  expect(actual.sessionId).toBe(expected.sessionId);
  expect(sortedBuckets(actual.buckets)).toEqual(sortedBuckets(expected.buckets));
};

interface ClaudeFixtureOptions {
  readonly id?: string;
  readonly requestId?: string;
  readonly sessionId?: string;
  readonly timestamp: string;
  readonly model?: string;
  readonly input?: number;
  readonly output?: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
  readonly hourly?: number;
  readonly costUsd?: number;
}

const claudeLine = (options: ClaudeFixtureOptions): string => {
  const message: Record<string, unknown> = {
    id: options.id,
    model: options.model ?? "claude-opus-5-5",
    usage: {
      input_tokens: options.input ?? 100,
      output_tokens: options.output ?? 10,
      cache_read_input_tokens: options.cacheRead ?? 50,
      cache_creation_input_tokens: options.cacheWrite ?? 20,
      cache_creation: options.hourly ? { ephemeral_1h_input_tokens: options.hourly } : undefined,
    },
  };
  if (options.id === undefined) delete message.id;
  const entry: Record<string, unknown> = {
    type: "assistant",
    timestamp: options.timestamp,
    sessionId: options.sessionId ?? "sess-1",
    message,
  };
  if (options.requestId !== undefined) entry.requestId = options.requestId;
  if (options.costUsd !== undefined) entry.costUSD = options.costUsd;
  return JSON.stringify(entry);
};

const codexMeta = (sessionId: string): string =>
  JSON.stringify({
    timestamp: "2026-11-27T10:00:00.000Z",
    type: "session_meta",
    payload: { id: sessionId },
  });

const codexTurn = (model: string, timestamp = "2026-11-27T10:00:01.000Z"): string =>
  JSON.stringify({
    timestamp,
    type: "turn_context",
    payload: { model },
  });

const codexCount = (input: number, cached: number, output: number, timestamp: string): string =>
  JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cached,
          cache_write_input_tokens: 0,
          output_tokens: output,
        },
      },
    },
  });

const writeLines = (path: string, lines: ReadonlyArray<string>, partialLast = false): void => {
  const content = lines.join("\n") + (partialLast ? "" : "\n");
  NodeFS.writeFileSync(path, content);
};

describe("incremental JSONL usage scanning", () => {
  test("Claude append updates streaming snapshots and matches a full rescan", async () => {
    const root = temp.make("scuttle-usage-incr-");
    const file = NodePath.join(root, "session.jsonl");
    writeLines(file, [
      claudeLine({ id: "msg-1", timestamp: "2026-11-27T09:10:00.000Z", output: 10, costUsd: 0.1 }),
      claudeLine({ id: "msg-1", timestamp: "2026-11-27T09:10:02.000Z", output: 200, costUsd: 0.2 }),
      claudeLine({
        requestId: "req-1",
        timestamp: "2026-11-27T09:11:00.000Z",
        input: 5,
        hourly: 12,
      }),
      claudeLine({ timestamp: "2026-11-27T09:12:00.000Z", input: 7 }),
    ]);

    const first = await scanFallback(jobFor("claude", file));
    const firstCheckpoint = parseCheckpoint(first.checkpoint);
    expect(firstCheckpoint).not.toBeNull();
    expect(firstCheckpoint?.offset).toBe(NodeFS.statSync(file).size);

    NodeFS.appendFileSync(
      file,
      [
        claudeLine({ id: "msg-2", timestamp: "2026-11-27T10:00:00.000Z", output: 30 }),
        claudeLine({
          id: "msg-1",
          timestamp: "2026-11-27T09:10:03.000Z",
          output: 250,
          costUsd: 0.3,
        }),
        claudeLine({ timestamp: "2026-11-27T10:01:00.000Z", input: 9 }),
      ].join("\n") + "\n",
    );

    const incremental = await scanFallback(jobFor("claude", file, first.checkpoint));
    const full = await scanFallback(jobFor("claude", file));
    expectSameUsage(incremental, full);
    expect(incremental.buckets[0]?.cacheCreation1hTokens).toBe(12);
    expect(parseCheckpoint(incremental.checkpoint)?.offset).toBe(NodeFS.statSync(file).size);

    NodeFS.appendFileSync(
      file,
      `${claudeLine({ id: "msg-3", timestamp: "2026-11-27T11:00:00.000Z", output: 11 })}\n`,
    );
    const secondIncremental = await scanFallback(jobFor("claude", file, incremental.checkpoint));
    expectSameUsage(secondIncremental, await scanFallback(jobFor("claude", file)));
  });

  test("partial trailing lines are ignored until completed, then counted once", async () => {
    const root = temp.make("scuttle-usage-partial-");
    const file = NodePath.join(root, "partial.jsonl");
    const line1 = claudeLine({ id: "part-1", timestamp: "2026-11-27T09:00:00.000Z", output: 10 });
    const line2 = claudeLine({ id: "part-2", timestamp: "2026-11-27T10:00:00.000Z", output: 20 });
    const prefix = line1 + "\n";
    const cut = Math.floor(line2.length / 2);
    NodeFS.writeFileSync(file, prefix + line2.slice(0, cut));

    const first = await scanFallback(jobFor("claude", file));
    expect(parseCheckpoint(first.checkpoint)?.offset).toBe(Buffer.byteLength(prefix));
    expect(first.buckets.reduce((sum, bucket) => sum + bucket.outputTokens, 0)).toBe(10);

    NodeFS.appendFileSync(file, `${line2.slice(cut)}\n`);
    const incremental = await scanFallback(jobFor("claude", file, first.checkpoint));
    const full = await scanFallback(jobFor("claude", file));
    expectSameUsage(incremental, full);
    expect(incremental.buckets.reduce((sum, bucket) => sum + bucket.outputTokens, 0)).toBe(30);
    expect(parseCheckpoint(incremental.checkpoint)?.offset).toBe(NodeFS.statSync(file).size);
  });

  test("truncation, in-place rewrite, rotation, and corrupt checkpoints fall back to full rescans", async () => {
    const root = temp.make("scuttle-usage-invalid-");
    const file = NodePath.join(root, "rotating.jsonl");
    writeLines(file, [
      claudeLine({ id: "a", timestamp: "2026-11-27T09:00:00.000Z", input: 100 }),
      claudeLine({ id: "b", timestamp: "2026-11-27T09:01:00.000Z", input: 200 }),
    ]);
    const initial = await scanFallback(jobFor("claude", file));

    NodeFS.writeFileSync(
      file,
      `${claudeLine({ id: "short", timestamp: "2026-11-27T09:02:00.000Z", input: 1 })}\n`,
    );
    const truncated = await scanFallback(jobFor("claude", file, initial.checkpoint));
    expectSameUsage(truncated, await scanFallback(jobFor("claude", file)));

    NodeFS.writeFileSync(
      file,
      [
        claudeLine({ id: "rewritten", timestamp: "2026-11-27T09:03:00.000Z", input: 7 }),
        claudeLine({ id: "rewritten-2", timestamp: "2026-11-27T09:04:00.000Z", input: 8 }),
        claudeLine({ id: "rewritten-3", timestamp: "2026-11-27T09:05:00.000Z", input: 9 }),
      ].join("\n") + "\n",
    );
    const rewritten = await scanFallback(jobFor("claude", file, truncated.checkpoint));
    expectSameUsage(rewritten, await scanFallback(jobFor("claude", file)));

    const backup = NodePath.join(root, "rotating.jsonl.1");
    NodeFS.renameSync(file, backup);
    writeLines(file, [
      claudeLine({ id: "rotated", timestamp: "2026-11-27T09:06:00.000Z", input: 42 }),
    ]);
    const rotated = await scanFallback(jobFor("claude", file, rewritten.checkpoint));
    expectSameUsage(rotated, await scanFallback(jobFor("claude", file)));

    for (const corrupt of [
      "not-a-checkpoint",
      rewritten.checkpoint.replace(/off=\d+/, "off=1"),
      `${rewritten.checkpoint}&d=broken`,
    ]) {
      const fallback = await scanFallback(jobFor("claude", file, corrupt));
      expectSameUsage(fallback, await scanFallback(jobFor("claude", file)));
    }
  });

  test("Codex continuation preserves cumulative totals across appends and resets", async () => {
    const root = temp.make("scuttle-usage-codex-");
    const file = NodePath.join(root, "rollout.jsonl");
    writeLines(file, [
      codexMeta("codex-sess"),
      codexTurn("gpt-6.2-sol"),
      codexCount(1000, 200, 50, "2026-11-27T10:00:05.000Z"),
      codexCount(1000, 200, 50, "2026-11-27T10:00:06.000Z"),
    ]);
    const first = await scanFallback(jobFor("codex", file));
    expect(parseCheckpoint(first.checkpoint)?.offset).toBe(NodeFS.statSync(file).size);

    NodeFS.appendFileSync(
      file,
      [
        codexCount(2500, 1400, 150, "2026-11-27T10:01:05.000Z"),
        codexCount(100, 20, 5, "2026-11-27T10:02:05.000Z"),
        codexCount(300, 100, 30, "2026-11-27T10:03:05.000Z"),
        codexCount(800, 50, 200, "2026-11-27T10:04:05.000Z"),
        codexTurn("gpt-6.2-pro", "2026-11-27T11:00:00.000Z"),
        codexCount(1200, 300, 260, "2026-11-27T11:00:05.000Z"),
      ].join("\n") + "\n",
    );

    const incremental = await scanFallback(jobFor("codex", file, first.checkpoint));
    const full = await scanFallback(jobFor("codex", file));
    expectSameUsage(incremental, full);
    expect(incremental.sessionId).toBe("codex-sess");

    const corrupt = await scanFallback(jobFor("codex", file, `${incremental.checkpoint}&b=bad`));
    expectSameUsage(corrupt, full);
  });

  test("native binary and TypeScript fallback produce identical buckets and interoperable checkpoints", async () => {
    const binary = nativeBinary();
    if (binary === null) return;
    const root = temp.make("scuttle-usage-parity-");
    const claudeFile = NodePath.join(root, "claude.jsonl");
    writeLines(claudeFile, [
      claudeLine({ id: "c1", timestamp: "2026-11-27T09:00:00.000Z", output: 10, costUsd: 0.5 }),
      claudeLine({ requestId: "r1", timestamp: "2026-11-27T09:05:00.000Z", input: 20 }),
      claudeLine({ timestamp: "2026-11-27T09:06:00.000Z", input: 30 }),
    ]);
    const codexFile = NodePath.join(root, "codex.jsonl");
    writeLines(codexFile, [
      codexMeta("codex-parity"),
      codexTurn("gpt-6.2-sol"),
      codexCount(1000, 200, 50, "2026-11-27T10:00:05.000Z"),
    ]);

    const previous = process.env.SCUTTLE_NATIVE_BIN;
    process.env.SCUTTLE_NATIVE_BIN = binary;
    try {
      const byPath = (results: ReadonlyArray<ScannedJsonlFileUsage>, path: string) => {
        const found = results.find((result) => result.sourceKey === path);
        if (!found) throw new Error(`missing result for ${path}`);
        return found;
      };
      const jobs = [jobFor("claude", claudeFile), jobFor("codex", codexFile)];
      const tsResults = await scanJsonlBatch(jobs, { disableNative: true });
      const nativeResults = await scanJsonlBatch(jobs);
      for (const job of jobs) {
        const ts = byPath(tsResults, job.path);
        const native = byPath(nativeResults, job.path);
        expectSameUsage(native, ts);
        expect(native.checkpoint).toBe(ts.checkpoint);
      }

      NodeFS.appendFileSync(
        claudeFile,
        claudeLine({ id: "c2", timestamp: "2026-11-27T10:00:00.000Z", output: 7 }) + "\n",
      );
      NodeFS.appendFileSync(
        codexFile,
        codexCount(1800, 900, 120, "2026-11-27T10:01:05.000Z") + "\n",
      );

      const tsCheckpointJobs = [
        jobFor("claude", claudeFile, byPath(tsResults, claudeFile).checkpoint),
        jobFor("codex", codexFile, byPath(tsResults, codexFile).checkpoint),
      ];
      const nativeCheckpointJobs = [
        jobFor("claude", claudeFile, byPath(nativeResults, claudeFile).checkpoint),
        jobFor("codex", codexFile, byPath(nativeResults, codexFile).checkpoint),
      ];
      const [nativeAfterTs, tsAfterNative] = await Promise.all([
        scanJsonlBatch(tsCheckpointJobs),
        scanJsonlBatch(nativeCheckpointJobs, { disableNative: true }),
      ]);
      const fullAfter = await scanJsonlBatch([
        jobFor("claude", claudeFile),
        jobFor("codex", codexFile),
      ]);
      for (const job of jobs) {
        const expected = byPath(fullAfter, job.path);
        const fromTs = byPath(nativeAfterTs, job.path);
        const fromNative = byPath(tsAfterNative, job.path);
        expectSameUsage(fromTs, expected);
        expectSameUsage(fromNative, expected);
        expect(fromTs.checkpoint).toBe(fromNative.checkpoint);
      }
    } finally {
      if (previous === undefined) delete process.env.SCUTTLE_NATIVE_BIN;
      else process.env.SCUTTLE_NATIVE_BIN = previous;
    }
  });
});
