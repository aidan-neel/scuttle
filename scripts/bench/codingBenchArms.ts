import { estimateCostUsd } from "../../apps/server/src/services/usage/pricing.ts";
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
import { cacheHitRate, type Telemetry } from "./codingBenchModel.ts";
import type { AnthropicCapture, CapturedRequest } from "./harnessCompareCapture.ts";
import { num, OVERFLOW_PATTERN, spawnJsonl, TOOL_ACTIVITY_KINDS } from "./harnessCompareSides.ts";

export interface ArmInput {
  readonly workdir: string;
  readonly prompt: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly capture: AnthropicCapture;
  readonly log: (line: string) => void;
}

export interface ArmRun {
  readonly telemetry: Telemetry;
  readonly reply: string;
}

/** What the agent CLI itself reported, before the proxy's request-level view is folded in. */
interface Reported {
  readonly reply: string;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly costByModel: Readonly<Record<string, number>>;
  readonly toolCalls: number;
  readonly overflows: number;
  readonly error: string | null;
}

const isAgentLoop = (request: CapturedRequest, model: string) =>
  request.model.startsWith(model) && request.toolCount > 0;

/**
 * Tokens come from the proxy (every Messages API call in the task window, side calls included), so
 * both arms are counted the same way. Cost is the CLI's own session total, counted once.
 */
const telemetryOf = (
  window: ReadonlyArray<CapturedRequest>,
  reported: Reported,
  model: string,
  wallClockMs: number,
  timedOut: boolean,
): Telemetry => {
  const metered = window.filter((request) => request.usage !== null);
  const total = (key: "inputTokens" | "cacheReadTokens" | "cacheCreationTokens" | "outputTokens") =>
    metered.reduce((sum, request) => sum + (request.usage?.[key] ?? 0), 0);
  const tokens = {
    inputTokens: total("inputTokens"),
    cacheReadTokens: total("cacheReadTokens"),
    cacheCreationTokens: total("cacheCreationTokens"),
    outputTokens: total("outputTokens"),
  };
  const estimatedCostUsd = metered.reduce(
    (sum, request) =>
      sum +
      estimateCostUsd(request.model, {
        inputTokens: request.usage?.inputTokens ?? 0,
        outputTokens: request.usage?.outputTokens ?? 0,
        cacheReadTokens: request.usage?.cacheReadTokens ?? 0,
        cacheWriteTokens: request.usage?.cacheCreationTokens ?? 0,
      }),
    0,
  );
  const loop = window.filter((request) => isAgentLoop(request, model));
  const first = loop[0];

  return {
    ...tokens,
    cacheHitRate: cacheHitRate(tokens),
    costUsd: reported.costUsd,
    estimatedCostUsd,
    costByModel: reported.costByModel,
    reportedTokens: {
      inputTokens: reported.inputTokens,
      cacheReadTokens: reported.cacheReadTokens,
      cacheCreationTokens: reported.cacheCreationTokens,
      outputTokens: reported.outputTokens,
    },
    wallClockMs,
    toolCalls: reported.toolCalls,
    assistantTurns: loop.length,
    sideRequests: window.length - loop.length,
    unmeteredRequests: window.length - metered.length,
    contextOverflows: reported.overflows,
    timedOut,
    exitError: timedOut ? `timed out after ${wallClockMs}ms` : reported.error,
    prefix: first
      ? { systemBytes: first.systemBytes, toolsBytes: first.toolsBytes, toolCount: first.toolCount }
      : null,
  };
};

const modelCosts = (modelUsage: unknown): Record<string, number> =>
  Object.fromEntries(
    Object.entries(isRecord(modelUsage) ? modelUsage : {}).flatMap(([model, entry]) =>
      isRecord(entry) && typeof entry.costUSD === "number" ? [[model, entry.costUSD] as const] : [],
    ),
  );

/** Raw `claude -p`, one fresh session per task, the way a script drives it. */
export const runRawArm = async (input: ArmInput): Promise<ArmRun> => {
  let result: JsonRecord = {};
  let overflows = 0;
  const toolIds = new Set<string>();
  const cmd = [
    "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    input.model,
    "--permission-mode",
    "bypassPermissions",
    "--allow-dangerously-skip-permissions",
    "--",
    input.prompt,
  ];
  const env = { ...process.env, ANTHROPIC_BASE_URL: input.capture.url };
  const from = input.capture.requests.length;
  const started = performance.now();
  const exit = await spawnJsonl(
    cmd,
    { repoDir: input.workdir, timeoutMs: input.timeoutMs },
    env,
    (event) => {
      if (event.type === "system" && event.subtype === "compact_boundary") overflows += 1;
      if (event.type === "result") result = event;
      if (event.type !== "assistant" || event.parent_tool_use_id || !isRecord(event.message))
        return;
      const content = Array.isArray(event.message.content) ? event.message.content : [];
      for (const block of content) {
        if (isRecord(block) && block.type === "tool_use") toolIds.add(String(block.id));
      }
    },
  );
  const wallClockMs = Math.round(performance.now() - started);
  await input.capture.settled();
  const usage = isRecord(result.usage) ? result.usage : {};
  const reply = typeof result.result === "string" ? result.result : "";
  const error =
    result.is_error === true || exit.exitCode !== 0
      ? reply || exit.stderr || `exit ${exit.exitCode}`
      : null;
  const reported: Reported = {
    reply,
    inputTokens: num(usage.input_tokens),
    cacheReadTokens: num(usage.cache_read_input_tokens),
    cacheCreationTokens: num(usage.cache_creation_input_tokens),
    outputTokens: num(usage.output_tokens),
    costUsd: typeof result.total_cost_usd === "number" ? result.total_cost_usd : null,
    costByModel: modelCosts(result.modelUsage),
    toolCalls: toolIds.size,
    overflows: overflows + (error !== null && OVERFLOW_PATTERN.test(error) ? 1 : 0),
    error,
  };
  const window = input.capture.requests.slice(from);
  const timedOut = wallClockMs >= input.timeoutMs && result.type !== "result";

  return { telemetry: telemetryOf(window, reported, input.model, wallClockMs, timedOut), reply };
};

const scuttleReported = (turn: JsonRecord, detail: JsonRecord): Reported => {
  const totals = isRecord(detail.turnTotals) ? detail.turnTotals : {};
  const activities = records(turn.activities ?? [], "turn.activities");
  const error =
    optString(turn, "error") ??
    (turn.status === "completed" ? null : `status ${String(turn.status)}`);
  const byModel = Array.isArray(detail.costByModel) ? detail.costByModel.filter(isRecord) : [];

  return {
    reply: optString(turn, "assistantMessage") ?? "",
    inputTokens: num(totals.inputTokens),
    cacheReadTokens: num(totals.cacheReadTokens),
    cacheCreationTokens: num(totals.cacheCreationTokens),
    outputTokens: num(totals.outputTokens),
    costUsd: typeof turn.costUsd === "number" ? turn.costUsd : null,
    costByModel: Object.fromEntries(byModel.map((cost) => [String(cost.model), num(cost.costUsd)])),
    toolCalls: activities.filter((a) => TOOL_ACTIVITY_KINDS.has(String(a.kind))).length,
    overflows:
      activities.filter((a) => a.kind === "compaction").length +
      (error !== null && OVERFLOW_PATTERN.test(error) ? 1 : 0),
    error,
  };
};

/**
 * Scuttle's own server on an isolated database, driven over the HTTP API the web app uses. The
 * server starts before the timed window, as a running app would be; the window is thread start to
 * settled turn.
 */
export const runScuttleArm = async (input: ArmInput): Promise<ArmRun> => {
  const h = await startHarness({
    web: "none",
    home: "linked",
    startupProbes: true,
    keepTemp: false,
    log: () => {},
    env: { ANTHROPIC_BASE_URL: input.capture.url },
  });
  try {
    await waitForProvider(h, "claude", input.log);
    const projectId = await createProject(h, input.workdir);
    await input.capture.settled();
    const from = input.capture.requests.length;
    const started = performance.now();
    const created = asRecord(
      await h.apiOk("POST", "/api/threads", {
        projectId,
        prompt: input.prompt,
        runtime: "local",
        branch: "main",
        modelSelection: { providerId: "claude", providerKind: "claude", model: input.model },
        runtimeMode: "full-access",
      }),
      "thread detail",
    );
    const threadId = getString(asRecord(created.thread, "thread"), "id", "thread");
    const settled = (detail: JsonRecord) =>
      turnsOf(detail).length > 0 &&
      turnsOf(detail).every((turn) => turn.status !== "running") &&
      threadStatus(detail) !== "running";
    const finished = await waitForThread(h, threadId, settled, input.timeoutMs).catch(() => null);
    const wallClockMs = Math.round(performance.now() - started);
    if (finished === null) {
      await h.api("POST", `/api/threads/${threadId}/interrupt`, {});
      await waitForThread(h, threadId, settled, 30_000).catch(() => null);
    }
    const turn = turnsOf(await getThreadDetail(h, threadId)).at(-1) ?? {};
    const row = h
      .sqlite()
      .query<{ detail: string | null }, [string]>(
        "SELECT cost_detail_json AS detail FROM turns WHERE id = ?",
      )
      .get(String(turn.id ?? ""));
    const parsed: unknown = row?.detail ? JSON.parse(row.detail) : {};
    const reported = scuttleReported(turn, isRecord(parsed) ? parsed : {});
    await input.capture.settled();
    const window = input.capture.requests.slice(from);

    return {
      telemetry: telemetryOf(window, reported, input.model, wallClockMs, finished === null),
      reply: reported.reply,
    };
  } finally {
    await h.stop();
  }
};
