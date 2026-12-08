import {
  createProject,
  getThreadDetail,
  threadStatus,
  turnsOf,
  waitForProvider,
} from "../e2e/fixtures.ts";
import { type Harness, startHarness } from "../e2e/harness.ts";
import { asRecord, getString, isRecord, type JsonRecord, records } from "../e2e/json.ts";
import type { AnthropicCapture, CapturedRequest } from "./harnessCompareCapture.ts";
import {
  type HardTelemetry,
  LEAD_MODEL,
  SCUTTLE_MODEL_STACK,
  SCUTTLE_MODEL_TIERS,
  SUBAGENT_TOOLS,
  skillFromActivity,
  skillFromToolUse,
  totalUsage,
  usageByModel,
} from "./hardCodingBenchModel.ts";
import { OVERFLOW_PATTERN, spawnJsonl, TOOL_ACTIVITY_KINDS } from "./harnessCompareSides.ts";

export interface ArmInput {
  readonly workdir: string;
  readonly prompt: string;
  readonly timeoutMs: number;
  readonly capture: AnthropicCapture;
  readonly log: (line: string) => void;
}

export interface ArmRun {
  readonly telemetry: HardTelemetry;
  readonly reply: string;
}

type Observed = Omit<HardTelemetry, "apiCalls" | "unmeteredRequests" | "byModel" | "total">;

const telemetryOf = (window: ReadonlyArray<CapturedRequest>, observed: Observed): HardTelemetry => {
  const byModel = usageByModel(window);
  return {
    ...observed,
    apiCalls: window.length,
    unmeteredRequests: window.filter((request) => request.usage === null).length,
    byModel,
    total: totalUsage(byModel),
  };
};

/** Raw `claude -p` on Opus 5.5 with full permissions, one fresh session per task. */
export const runRawOpus = async (input: ArmInput): Promise<ArmRun> => {
  let result: JsonRecord = {};
  let overflows = 0;
  const toolIds = new Set<string>();
  const subagentIds = new Set<string>();
  const skills: string[] = [];
  const cmd = [
    "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    LEAD_MODEL,
    "--permission-mode",
    "bypassPermissions",
    "--allow-dangerously-skip-permissions",
    "--",
    input.prompt,
  ];
  const env = { ...process.env, ANTHROPIC_BASE_URL: input.capture.url };
  await input.capture.settled();
  const from = input.capture.requests.length;
  const started = performance.now();
  const exit = await spawnJsonl(
    cmd,
    { repoDir: input.workdir, timeoutMs: input.timeoutMs },
    env,
    (event) => {
      if (event.type === "system" && event.subtype === "compact_boundary") overflows += 1;
      if (event.type === "result") result = event;
      if (event.type !== "assistant" || !isRecord(event.message)) return;
      const content = Array.isArray(event.message.content) ? event.message.content : [];
      for (const block of content) {
        if (!isRecord(block) || block.type !== "tool_use") continue;
        const id = String(block.id);
        const name = String(block.name);
        toolIds.add(id);
        if (SUBAGENT_TOOLS.has(name)) subagentIds.add(id);
        const skill = skillFromToolUse(name, block.input);
        if (skill !== null) skills.push(skill);
      }
    },
  );
  const wallClockMs = Math.round(performance.now() - started);
  await input.capture.settled();
  const reply = typeof result.result === "string" ? result.result : "";
  const timedOut = wallClockMs >= input.timeoutMs && result.type !== "result";
  const error =
    result.is_error === true || exit.exitCode !== 0
      ? reply || exit.stderr || `exit ${exit.exitCode}`
      : null;
  const telemetry = telemetryOf(input.capture.requests.slice(from), {
    wallClockMs,
    timedOut,
    exitError: timedOut ? `timed out after ${wallClockMs}ms` : error,
    toolCalls: toolIds.size,
    subagents: subagentIds.size,
    skillsUsed: skills,
    contextOverflows: overflows + (error !== null && OVERFLOW_PATTERN.test(error) ? 1 : 0),
    reportedCostUsd: typeof result.total_cost_usd === "number" ? result.total_cost_usd : null,
  });
  return { telemetry, reply };
};

const ACTIVE_DELEGATIONS = new Set(["queued", "running", "waiting_parent"]);

interface AgentSnapshot {
  readonly leadDetail: JsonRecord;
  readonly delegations: ReadonlyArray<JsonRecord>;
}

const snapshot = async (h: Harness, agentId: string): Promise<AgentSnapshot> => {
  const detail = asRecord(await h.apiOk("GET", `/api/agents/${agentId}`), "agent detail");
  return {
    leadDetail: asRecord(detail.primaryThread, "agent.primaryThread"),
    delegations: records(detail.delegations ?? [], "agent.delegations"),
  };
};

const isQuiet = (s: AgentSnapshot) =>
  turnsOf(s.leadDetail).length > 0 &&
  turnsOf(s.leadDetail).every((turn) => turn.status !== "running") &&
  threadStatus(s.leadDetail) !== "running" &&
  s.delegations.every((d) => !ACTIVE_DELEGATIONS.has(String(d.status)));

/**
 * The lead wakes again when a subagent reports back, so a quiet moment is not the end. The run is
 * settled once lead and subagents stay quiet for `stableMs`.
 */
const waitForSettled = async (
  h: Harness,
  agentId: string,
  timeoutMs: number,
  stableMs = 10_000,
) => {
  const deadline = Date.now() + timeoutMs;
  let quietSince: number | null = null;
  while (Date.now() < deadline) {
    const s = await snapshot(h, agentId);
    quietSince = isQuiet(s) ? (quietSince ?? Date.now()) : null;
    if (quietSince !== null && Date.now() - quietSince >= stableMs) return true;
    await Bun.sleep(2_000);
  }
  return false;
};

const interruptAll = async (h: Harness, s: AgentSnapshot) => {
  const lead = getString(asRecord(s.leadDetail.thread, "thread"), "id", "thread");
  const children = s.delegations
    .filter((d) => ACTIVE_DELEGATIONS.has(String(d.status)))
    .map((d) => String(d.childThreadId));
  for (const threadId of [lead, ...children]) {
    await h.api("POST", `/api/threads/${threadId}/interrupt`, {});
  }
};

const threadActivityStats = (details: ReadonlyArray<JsonRecord>) => {
  const turns = details.flatMap((detail) => turnsOf(detail));
  const activities = turns.flatMap((turn) => records(turn.activities ?? [], "turn.activities"));
  const errors = turns.map((turn) => (typeof turn.error === "string" ? turn.error : ""));
  return {
    toolCalls: activities.filter((a) => TOOL_ACTIVITY_KINDS.has(String(a.kind))).length,
    skillsUsed: activities.flatMap((a) => {
      const skill = skillFromActivity(
        String(a.label),
        typeof a.detail === "string" ? a.detail : undefined,
      );
      return skill === null ? [] : [skill];
    }),
    contextOverflows:
      activities.filter((a) => a.kind === "compaction").length +
      errors.filter((e) => OVERFLOW_PATTERN.test(e)).length,
    reportedCostUsd: turns.reduce(
      (sum, turn) => sum + (typeof turn.costUsd === "number" ? turn.costUsd : 0),
      0,
    ),
  };
};

/**
 * A Scuttle Bot Lead on Opus 5.5 with the Claude-only tier stack, vendored astack skills on and the
 * Scuttle MCP server wired by the agent runtime. The server starts before the timed window, as a
 * running app would; the window is the turn POST to a settled lead with no active subagents.
 */
export const runScuttleStack = async (input: ArmInput): Promise<ArmRun> => {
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
    await h.apiOk("PATCH", "/api/skill-settings", { enabled: true, optInPromptResolved: true });
    await h.apiOk("PUT", "/api/model-tiers", {
      scope: { kind: "global" },
      config: SCUTTLE_MODEL_TIERS,
    });
    await h.apiOk("PUT", "/api/model-tiers/enabled", { enabled: true });
    const projectId = await createProject(h, input.workdir);
    const agent = asRecord(
      await h.apiOk("POST", "/api/agents", {
        projectId,
        name: "Bench Lead",
        runtime: "local",
        modelSelection: SCUTTLE_MODEL_STACK.agent,
        modelStack: SCUTTLE_MODEL_STACK,
        startOnboarding: false,
      }),
      "agent",
    );
    const agentId = getString(agent, "id", "agent");
    const leadThreadId = getString(agent, "primaryThreadId", "agent");
    await input.capture.settled();
    const from = input.capture.requests.length;
    const started = performance.now();
    await h.apiOk("POST", `/api/agents/${agentId}/turns`, {
      prompt: input.prompt,
      runtimeMode: "full-access",
    });
    const settled = await waitForSettled(h, agentId, input.timeoutMs);
    const wallClockMs = Math.round(performance.now() - started);
    if (!settled) {
      await interruptAll(h, await snapshot(h, agentId));
      await waitForSettled(h, agentId, 30_000, 2_000);
    }
    const final = await snapshot(h, agentId);
    const childIds = final.delegations.map((d) => String(d.childThreadId));
    const details = [
      await getThreadDetail(h, leadThreadId),
      ...(await Promise.all(childIds.map((id) => getThreadDetail(h, id)))),
    ];
    const lastTurn = turnsOf(details[0]!).at(-1) ?? {};
    const error = typeof lastTurn.error === "string" ? lastTurn.error : null;
    await input.capture.settled();
    const stats = threadActivityStats(details);
    const telemetry = telemetryOf(input.capture.requests.slice(from), {
      ...stats,
      wallClockMs,
      timedOut: !settled,
      exitError: settled ? error : `timed out after ${wallClockMs}ms`,
      subagents: final.delegations.length,
    });
    const reply = typeof lastTurn.assistantMessage === "string" ? lastTurn.assistantMessage : "";
    return { telemetry, reply };
  } finally {
    await h.stop();
  }
};
