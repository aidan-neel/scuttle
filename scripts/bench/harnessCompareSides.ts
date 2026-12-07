import * as NodePath from "node:path";
import {
  createProject,
  getThreadDetail,
  threadStatus,
  turnsOf,
  waitForProvider,
  waitForThread,
} from "../e2e/fixtures.ts";
import { startHarness } from "../e2e/harness.ts";
import { asRecord, getString, isRecord, type JsonRecord, optString, records } from "../e2e/json.ts";
import {
  type AnthropicCapture,
  type TurnPrefixStats,
  turnPrefixStats,
} from "./harnessCompareCapture.ts";
import { FROZEN_TURNS, type TurnCheck } from "./harnessCompareTask.ts";

export type Provider = "claude" | "codex";

export interface TurnMetrics {
  readonly turn: number;
  readonly id: string;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly wallMs: number;
  readonly toolCalls: number;
  readonly check: TurnCheck;
  readonly error: string | null;
  readonly overflows: number;
  readonly prefix: TurnPrefixStats | null;
}

export interface SideContext {
  readonly provider: Provider;
  readonly model: string;
  readonly repoDir: string;
  readonly capture: AnthropicCapture | null;
  readonly timeoutMs: number;
  readonly log: (line: string) => void;
}

interface TurnOutcome {
  readonly reply: string;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly toolCalls: number;
  readonly error: string | null;
  readonly overflows: number;
}

export const num = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

export const OVERFLOW_PATTERN = /prompt is too long|context window|context_length|maximum context/i;

/** Runs the frozen turns in order and measures each one the same way on every side. */
const runTurns = async (
  ctx: SideContext,
  runOne: (prompt: string, turn: number) => Promise<TurnOutcome>,
): Promise<ReadonlyArray<TurnMetrics>> => {
  const results: TurnMetrics[] = [];
  const sessionStart = ctx.capture?.requests.length ?? 0;
  let previousEnd = sessionStart;
  for (const [index, turn] of FROZEN_TURNS.entries()) {
    const from = ctx.capture?.requests.length ?? 0;
    const started = performance.now();
    const outcome = await runOne(turn.prompt, index + 1);
    const wallMs = Math.round(performance.now() - started);
    const to = ctx.capture?.requests.length ?? 0;
    const check = turn.verify(ctx.repoDir, outcome.reply);
    const prefix =
      ctx.capture === null
        ? null
        : turnPrefixStats(ctx.capture.requests, from, to, ctx.model, sessionStart, previousEnd);
    previousEnd = to;
    ctx.log(
      `  turn ${index + 1} ${turn.id}: ${check.ok ? "ok" : "FAIL"} ${wallMs}ms read=${outcome.cacheReadTokens} create=${outcome.cacheCreationTokens} in=${outcome.inputTokens}${outcome.error ? ` error=${outcome.error}` : ""}`,
    );
    results.push({ turn: index + 1, id: turn.id, wallMs, check, prefix, ...outcome });
  }

  return results;
};

const readJsonLines = async (
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: JsonRecord) => void,
) => {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of stream) {
    buffered += decoder.decode(chunk, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim().startsWith("{")) continue;
      try {
        const parsed: unknown = JSON.parse(line);
        if (isRecord(parsed)) onEvent(parsed);
      } catch {
        // Diagnostic lines are not events.
      }
    }
  }
};

export const spawnJsonl = async (
  cmd: ReadonlyArray<string>,
  ctx: Pick<SideContext, "repoDir" | "timeoutMs">,
  env: Record<string, string | undefined>,
  onEvent: (event: JsonRecord) => void,
) => {
  const proc = Bun.spawn([...cmd], {
    cwd: ctx.repoDir,
    env,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  const timer = setTimeout(() => proc.kill(), ctx.timeoutMs);
  const stderr = new Response(proc.stderr).text();
  await readJsonLines(proc.stdout, onEvent);
  const exitCode = await proc.exited;
  clearTimeout(timer);

  return { exitCode, stderr: (await stderr).trim().slice(-400) };
};

/** Raw `claude -p` with `--resume`, the way a script or another harness drives it. */
export const runRawClaude = (ctx: SideContext) => {
  let sessionId: string | null = null;
  let sessionCostBefore = 0;
  const env = { ...process.env, ...(ctx.capture ? { ANTHROPIC_BASE_URL: ctx.capture.url } : {}) };

  return runTurns(ctx, async (prompt) => {
    let result: JsonRecord | null = null;
    let toolCalls = 0;
    let overflows = 0;
    const cmd = [
      "claude",
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--model",
      ctx.model,
      "--permission-mode",
      "bypassPermissions",
      "--allow-dangerously-skip-permissions",
      ...(sessionId ? ["--resume", sessionId] : []),
      "--",
      prompt,
    ];
    const exit = await spawnJsonl(cmd, ctx, env, (event) => {
      if (typeof event.session_id === "string") sessionId = event.session_id;
      if (event.type === "system" && event.subtype === "compact_boundary") overflows += 1;
      if (event.type === "result") result = event;
      if (event.type !== "assistant" || event.parent_tool_use_id || !isRecord(event.message))
        return;
      const content = Array.isArray(event.message.content) ? event.message.content : [];
      toolCalls += content.filter((block) => isRecord(block) && block.type === "tool_use").length;
    });
    const final: JsonRecord = result ?? {};
    const usage = isRecord(final.usage) ? final.usage : {};
    const modelUsage = isRecord(final.modelUsage) ? Object.values(final.modelUsage) : [];
    // A resumed session reports its running cost, so a turn costs the difference.
    const costs = modelUsage.filter(isRecord).map((entry) => num(entry.costUSD));
    const sessionCost = costs.reduce((a, b) => a + b, 0);
    const turnCost = sessionCost - sessionCostBefore;
    sessionCostBefore = sessionCost;
    const reply = typeof final.result === "string" ? final.result : "";
    const error =
      final.is_error === true || exit.exitCode !== 0
        ? reply || exit.stderr || `exit ${exit.exitCode}`
        : null;

    return {
      reply,
      inputTokens: num(usage.input_tokens),
      cacheReadTokens: num(usage.cache_read_input_tokens),
      cacheCreationTokens: num(usage.cache_creation_input_tokens),
      outputTokens: num(usage.output_tokens),
      costUsd: costs.length > 0 ? turnCost : null,
      toolCalls,
      error,
      overflows: overflows + (error !== null && OVERFLOW_PATTERN.test(error) ? 1 : 0),
    };
  });
};

const CODEX_TOOL_ITEMS = new Set([
  "command_execution",
  "file_change",
  "mcp_tool_call",
  "web_search",
]);

/** Raw `codex exec --json` with `exec resume`, OpenAI's own CLI loop. */
export const runRawCodex = (ctx: SideContext) => {
  let threadId: string | null = null;

  return runTurns(ctx, async (prompt) => {
    let usage: JsonRecord = {};
    let reply = "";
    let toolCalls = 0;
    let failure: string | null = null;
    const flags = [
      "--json",
      "-m",
      ctx.model,
      "--dangerously-bypass-approvals-and-sandbox",
      "--skip-git-repo-check",
    ];
    const cmd = threadId
      ? ["codex", "exec", "resume", ...flags, threadId, prompt]
      : ["codex", "exec", ...flags, "-C", ctx.repoDir, prompt];
    const exit = await spawnJsonl(cmd, ctx, process.env, (event) => {
      if (event.type === "thread.started" && typeof event.thread_id === "string")
        threadId = event.thread_id;
      if (event.type === "turn.completed" && isRecord(event.usage)) usage = event.usage;
      if (event.type === "turn.failed" || event.type === "error")
        failure = JSON.stringify(event).slice(0, 300);
      if (event.type !== "item.completed" || !isRecord(event.item)) return;
      const itemType = optString(event.item, "type") ?? "";
      if (CODEX_TOOL_ITEMS.has(itemType)) toolCalls += 1;
      if (itemType === "agent_message") reply = optString(event.item, "text") ?? reply;
    });
    const cached = num(usage.cached_input_tokens);
    const error = failure ?? (exit.exitCode !== 0 ? exit.stderr || `exit ${exit.exitCode}` : null);

    return {
      reply,
      inputTokens: Math.max(0, num(usage.input_tokens) - cached),
      cacheReadTokens: cached,
      cacheCreationTokens: 0,
      outputTokens: num(usage.output_tokens),
      costUsd: null,
      toolCalls,
      error,
      overflows: error !== null && OVERFLOW_PATTERN.test(error) ? 1 : 0,
    };
  });
};

export const TOOL_ACTIVITY_KINDS = new Set(["command", "file", "search", "tool"]);

const scuttleOutcome = (turn: JsonRecord, totals: JsonRecord | null): TurnOutcome => {
  const usage = totals ?? (isRecord(turn.usage) ? turn.usage : {});
  const activities = records(turn.activities, "turn.activities");
  const error =
    optString(turn, "error") ??
    (turn.status === "completed" ? null : `status ${String(turn.status)}`);

  return {
    reply: optString(turn, "assistantMessage") ?? "",
    inputTokens: num(usage.inputTokens),
    cacheReadTokens: num(usage.cacheReadTokens),
    cacheCreationTokens: num(usage.cacheCreationTokens),
    outputTokens: num(usage.outputTokens),
    costUsd: typeof turn.costUsd === "number" ? turn.costUsd : null,
    toolCalls: activities.filter((a) => TOOL_ACTIVITY_KINDS.has(String(a.kind))).length,
    error,
    overflows:
      activities.filter((a) => a.kind === "compaction").length +
      (error !== null && OVERFLOW_PATTERN.test(error) ? 1 : 0),
  };
};

/** Scuttle's server, driven over its HTTP API like the web app does, on an isolated database. */
export const runScuttle = async (ctx: SideContext, serverMain: string) => {
  const env: Record<string, string> = ctx.capture ? { ANTHROPIC_BASE_URL: ctx.capture.url } : {};
  const h = await startHarness({
    web: "none",
    home: "linked",
    startupProbes: true,
    keepTemp: false,
    log: () => {},
    env,
    serverMain,
  });
  try {
    await waitForProvider(h, ctx.provider, ctx.log);
    const projectId = await createProject(h, ctx.repoDir);
    const modelSelection = {
      providerId: ctx.provider,
      providerKind: ctx.provider,
      model: ctx.model,
    };
    const db = h.sqlite();
    let threadId: string | null = null;

    return await runTurns(ctx, async (prompt, turnNumber) => {
      if (threadId === null) {
        const created = asRecord(
          await h.apiOk("POST", "/api/threads", {
            projectId,
            prompt,
            runtime: "local",
            branch: "main",
            modelSelection,
            runtimeMode: "full-access",
          }),
          "thread detail",
        );
        threadId = getString(asRecord(created.thread, "thread"), "id", "thread");
      } else {
        await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt });
      }
      const id = threadId;
      const settled = (detail: JsonRecord) => {
        const turns = turnsOf(detail);
        return (
          turns.length >= turnNumber &&
          turns.every((turn) => turn.status !== "running") &&
          threadStatus(detail) !== "running"
        );
      };
      await waitForThread(h, id, settled, ctx.timeoutMs).catch(() => null);
      const turn =
        turnsOf(await getThreadDetail(h, id)).findLast((t) => t.userMessage === prompt) ?? {};
      const row = db
        .query<{ detail: string | null }, [string]>(
          "SELECT cost_detail_json AS detail FROM turns WHERE id = ?",
        )
        .get(String(turn.id ?? ""));
      const detail: unknown = row?.detail ? JSON.parse(row.detail) : null;
      const totals = isRecord(detail) && isRecord(detail.turnTotals) ? detail.turnTotals : null;

      return scuttleOutcome(turn, totals);
    });
  } finally {
    await h.stop();
  }
};

export const serverMainOf = (root: string) => NodePath.join(root, "apps/server/src/main.ts");
