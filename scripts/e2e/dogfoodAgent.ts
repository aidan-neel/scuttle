import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { saveRunArtifacts, saveServerLogs } from "./dogfoodArtifacts.ts";
import { captureDogfoodScreens } from "./dogfoodCapture.ts";
import {
  createProject,
  getThreadDetail,
  threadStatus,
  turnsOf,
  waitForProvider,
} from "./fixtures.ts";
import { type Harness, startHarness, type WebMode } from "./harness.ts";
import { localBranches, teardownDogfood, worktreePaths } from "./dogfoodTeardown.ts";
import { asRecord, getArray, getString, optString, records } from "./json.ts";

export interface DogfoodOptions {
  readonly projectPath: string;
  readonly rounds: number;
  readonly model: string;
  readonly effort: string;
  readonly extraTask: string | null;
  readonly outDir: string;
  readonly web: WebMode;
  readonly keepTemp: boolean;
  readonly allowPr?: boolean;
  readonly roundTimeoutMs?: number;
  readonly runtime: DogfoodRuntime;
  readonly threadCode?: string | null;
  readonly setupScript?: string | null;
  readonly prompt?: string | null;
  readonly log: (line: string) => void;
}

export type DogfoodRuntime = "local" | "worktree";

export interface DogfoodOutcome {
  readonly ok: boolean;
  readonly agentId: string | null;
  readonly frictionReports: ReadonlyArray<string>;
  readonly outDir: string;
}

const FRICTION_HEADING = "## Friction Report";

const roundPrompt = (round: number, total: number, options: DogfoodOptions) =>
  [
    `Polish round ${round} of ${total} for this project.`,
    "1. Inspect the codebase and pick ONE small, high-value UI or DX polish item you can finish this round.",
    "2. Delegate the implementation to a worker subagent (use Scuttle's delegation tools, not an inline edit), review its result, and bounce it back if it is not right.",
    options.allowPr === true
      ? "3. Have the worker open a draft pull request for the change and add a PR watch on it."
      : "3. Do NOT push or open a pull request; keep the change local to the worker's worktree and summarize the diff instead.",
    "4. Run the project's checks that apply to the change.",
    "5. Exercise Scuttle's own tooling on purpose while you work: call scuttle_capabilities, scuttle_worktree_status and scuttle_worktree_list; track the polish item with scuttle_issue_create and move it with scuttle_issue_update (state plus a comment); save one memory with scuttle_memory_save and find it with scuttle_memory_list; delegate with scuttle_delegate_task linked to that issue, then end your turn so Scuttle wakes you when the worker settles, and read the result with scuttle_task_status / scuttle_thread_read. Paste the returned issue and worker `link` values verbatim and check that their telemetry looks plausible. Note every rough edge in tool names, schemas, responses, prompts, or timing.",
    `6. Finish with a section titled exactly "${FRICTION_HEADING}" that lists EVERY friction point you hit inside Scuttle this round: confusing tools, missing context, slow or failing steps, UI/API rough edges, delegation or PR-watch issues. One bullet per friction point with a concrete suggestion. Write "None" only if there truly was none.`,
    options.extraTask === null ? "" : `Additional task: ${options.extraTask}`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");

const handoffPrompt = (options: DogfoodOptions) =>
  [
    "Worktree handoff check (this turn only). You start in the project's local checkout, which is a disposable clone.",
    "1. Call scuttle_worktree_status and confirm you are on the local checkout, not a worktree.",
    "2. Make two uncommitted changes in the local checkout: append one line to a tracked file (README.md is fine) and create an untracked file named scuttle-handoff-probe.txt.",
    "3. Call scuttle_worktree_handoff with no baseRef and no startFromOrigin, so both changes move into a new worktree and the project's worktree setup script runs. Read its `setup` result (exit code, duration, output).",
    "4. Check with git (using absolute paths) that the new worktree has both changes and that the setup script's work exists there (node_modules and apps/web/dist).",
    "5. Call scuttle_worktree_status again and scuttle_worktree_list, and say whether they reflect the handoff. Do not start subagents this turn; the next turn runs in the new worktree.",
    `6. End with a section titled exactly "${FRICTION_HEADING}" listing every friction point in the handoff flow, one bullet each with a concrete suggestion. Write "None" only if there truly was none.`,
    options.extraTask === null ? "" : `Additional task: ${options.extraTask}`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");

interface WorkSnapshot {
  readonly settled: boolean;
  readonly summary: string;
  readonly childThreadIds: ReadonlyArray<string>;
}

const snapshotWork = async (
  h: Harness,
  agentId: string,
  primaryThreadId: string,
): Promise<WorkSnapshot> => {
  const detail = asRecord(await h.apiOk("GET", `/api/agents/${agentId}`), "agentDetail");
  const delegations = records(getArray(detail, "delegations"), "delegations");
  const active = delegations.filter((d) => d.status === "running" || d.status === "waiting_parent");
  const primary = await getThreadDetail(h, primaryThreadId);
  const status = threadStatus(primary);
  const lastTurn = turnsOf(primary).at(-1);
  const activities = lastTurn === undefined ? [] : records(lastTurn.activities, "activities");
  const lastActivity = activities.at(-1);
  return {
    settled: status === "idle" && active.length === 0,
    summary: `primary=${status} delegations=${delegations.length} active=${active.length}${lastActivity ? ` last="${String(lastActivity.label)}"` : ""}`,
    childThreadIds: delegations.map((d) => getString(d, "childThreadId")),
  };
};

export const waitUntilSettled = async (
  h: Harness,
  agentId: string,
  primaryThreadId: string,
  timeoutMs: number,
  log: (line: string) => void,
): Promise<WorkSnapshot> => {
  const deadline = Date.now() + timeoutMs;
  let lastSummary = "";
  let quietSince = 0;
  while (Date.now() < deadline) {
    const snap = await snapshotWork(h, agentId, primaryThreadId);
    if (snap.summary !== lastSummary) {
      log(`  ${new Date().toISOString().slice(11, 19)} ${snap.summary}`);
      lastSummary = snap.summary;
    }
    if (snap.settled) {
      quietSince = quietSince === 0 ? Date.now() : quietSince;
      if (Date.now() - quietSince >= 10_000) return snap;
    } else {
      quietSince = 0;
    }
    await Bun.sleep(3_000);
  }
  throw new Error(`Agent did not settle within ${Math.round(timeoutMs / 60_000)} minutes`);
};

export const extractFriction = (text: string): string | null => {
  const index = text.lastIndexOf(FRICTION_HEADING);
  return index === -1 ? null : text.slice(index).trim();
};

export const runDogfood = async (options: DogfoodOptions): Promise<DogfoodOutcome> => {
  const { log } = options;
  NodeFS.mkdirSync(options.outDir, { recursive: true });
  const h = await startHarness({
    web: options.web,
    home: "linked",
    startupProbes: true,
    keepTemp: options.keepTemp,
    log,
  });
  const frictionReports: string[] = [];
  let agentId: string | null = null;
  let projectId: string | null = null;
  let primaryThreadId: string | null = null;
  const branchesBefore = localBranches(options.projectPath);
  const worktreesBefore = worktreePaths(options.projectPath);
  let ok = false;
  const events = await h.events();
  try {
    await waitForProvider(h, "claude", log);
    projectId = await createProject(h, options.projectPath);
    await h.apiOk("PATCH", `/api/projects/${projectId}`, {
      worktreeSetupScript:
        options.setupScript ?? "bun install --frozen-lockfile && bun --filter @scuttle/web build",
      ...(options.threadCode != null ? { threadCode: options.threadCode } : {}),
    });
    const created = asRecord(
      await h.apiOk("POST", "/api/agents", {
        projectId,
        name: "Dogfood Opus",
        purpose: "Polish Scuttle by using Scuttle, and report every friction point.",
        runtime: options.runtime,
        modelSelection: {
          providerId: "claude",
          providerKind: "claude",
          model: options.model,
          effort: options.effort,
        },
        startOnboarding: false,
      }),
      "agent",
    );
    agentId = getString(created, "id", "agent");
    primaryThreadId = getString(created, "primaryThreadId", "agent");
    log(
      `agent ${agentId} primary thread ${primaryThreadId} (model ${options.model}/${options.effort})`,
    );
    let snap: WorkSnapshot = { settled: true, summary: "", childThreadIds: [] };
    const prompts =
      options.prompt != null
        ? [options.prompt]
        : [
            ...(options.runtime === "local" ? [handoffPrompt(options)] : []),
            ...Array.from({ length: options.rounds }, (_, i) =>
              roundPrompt(i + 1, options.rounds, options),
            ),
          ];
    for (let round = 1; round <= prompts.length; round += 1) {
      log(`round ${round}/${prompts.length}: sending task`);
      await h.apiOk("POST", `/api/agents/${agentId}/turns`, { prompt: prompts[round - 1] });
      await Bun.sleep(2_000);
      const startedAt = Date.now();
      snap = await waitUntilSettled(
        h,
        agentId,
        primaryThreadId,
        options.roundTimeoutMs ?? 45 * 60_000,
        log,
      );
      const last = turnsOf(await getThreadDetail(h, primaryThreadId)).at(-1);
      const friction = extractFriction(String(last?.assistantMessage ?? ""));
      frictionReports.push(
        `# Round ${round}\n\n${friction ?? "(agent did not produce a Friction Report section)"}`,
      );
      log(
        `round ${round} settled after ${Math.round((Date.now() - startedAt) / 1000)}s: ${friction === null ? "no friction section" : "friction report captured"}`,
      );
    }
    await saveRunArtifacts({
      h,
      outDir: options.outDir,
      agentId,
      threadIds: [primaryThreadId, ...snap.childThreadIds],
      frictionReports,
      eventCount: events.events.length,
    });
    const uiErrors = await captureDogfoodScreens({
      h,
      outDir: options.outDir,
      agentId,
      childThreadIds: snap.childThreadIds,
      log,
    });
    NodeFS.writeFileSync(NodePath.join(options.outDir, "ui-errors.txt"), uiErrors.join("\n"));
    ok = true;
  } catch (err) {
    log(`dogfood failed: ${err instanceof Error ? err.message : String(err)}`);
    if (agentId !== null && primaryThreadId !== null) {
      const partial = { h, outDir: options.outDir, agentId, frictionReports };
      const threadId = primaryThreadId;
      await snapshotWork(h, agentId, threadId)
        .then((snap) =>
          saveRunArtifacts({
            ...partial,
            threadIds: [threadId, ...snap.childThreadIds],
            eventCount: events.events.length,
          }),
        )
        .catch((cause) => log(`could not save partial artifacts: ${String(cause)}`));
    }
  } finally {
    const eventKinds = new Map<string, number>();
    for (const event of events.events) {
      const kind = optString(event, "kind") ?? "unknown";
      eventKinds.set(kind, (eventKinds.get(kind) ?? 0) + 1);
    }
    NodeFS.writeFileSync(
      NodePath.join(options.outDir, "ws-events.json"),
      JSON.stringify(Object.fromEntries(eventKinds), null, 2),
    );
    await teardownDogfood({
      h,
      repo: options.projectPath,
      branchesBefore,
      worktreesBefore,
      projectId,
      agentId,
      outDir: options.outDir,
      keepTemp: options.keepTemp,
      log,
    }).catch((err) => log(`teardown failed: ${err instanceof Error ? err.message : String(err)}`));
    saveServerLogs(h, options.outDir);
    await h.stop();
  }
  log(`dogfood artifacts: ${options.outDir}`);
  return { ok, agentId, frictionReports, outDir: options.outDir };
};
