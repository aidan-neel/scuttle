import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { Driver, type Page } from "./cdpDriver.ts";
import { saveRunArtifacts, saveServerLogs } from "./dogfoodArtifacts.ts";
import { createProject, getThreadDetail, turnsOf, waitForProvider } from "./fixtures.ts";
import { type Harness, REPO_ROOT, startHarness, type WebMode } from "./harness.ts";
import { asRecord, getString, type JsonRecord, optString, records } from "./json.ts";
import { COMPOSER, type Check, js, typeInComposer } from "./scenarioKit.ts";
import {
  bubbleOnTop,
  gluedSentences,
  installBubbleSampler,
  installSummarySampler,
  leakedProcesses,
  readBubbleSamples,
  readSummarySamples,
  sessionTextBlocks,
  unseparatedBlocks,
  workSummary,
} from "./steerProbes.ts";

export interface SteerLiveOptions {
  readonly model: string;
  readonly effort: string;
  readonly outDir: string;
  readonly web: WebMode;
  readonly keepTemp: boolean;
  readonly log: (line: string) => void;
}

// An unusual duration, so a leaked child of the superseded run can be found by name.
// Claude Code refuses a bare foreground `sleep`, so the long step runs through Python.
const SLEEP_SECONDS = 47;
const SLEEP_COMMAND = `python3 -c "import time; time.sleep(${SLEEP_SECONDS})"`;

const FIRST_PROMPT = [
  "Read-only repo inspection; do not modify any file.",
  "Work in separate steps and write one short sentence before each tool call:",
  "(1) run `git log --oneline -3`;",
  "(2) list the directories under packages/;",
  `(3) run \`${SLEEP_COMMAND}\` in the foreground and wait for it;`,
  "(4) read packages/shared/package.json;",
  "(5) summarize what you found.",
].join(" ");

const STEER_PROMPT = [
  "Change of plan: drop the earlier steps.",
  "First say in one sentence what you had already found before this message.",
  "Then, writing one short sentence before each tool call:",
  "(1) run `git branch --show-current`;",
  "(2) count the files in packages/contracts/src.",
  "Finish with a two-paragraph summary. Do not modify any file.",
].join(" ");

const cloneProject = (dir: string) => {
  NodeFS.rmSync(dir, { recursive: true, force: true });
  const run = (args: ReadonlyArray<string>) => {
    const res = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
    if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr.toString()}`);
  };
  run(["clone", "--quiet", "--local", REPO_ROOT, dir]);
  run(["-C", dir, "remote", "set-url", "--push", "origin", "DISABLED"]);
  return dir;
};

const toolActivities = (turn: JsonRecord) =>
  records(turn.activities, "activities").filter((a) => a.kind !== "thinking");

const pollThread = async (
  h: Harness,
  threadId: string,
  predicate: (turns: ReadonlyArray<JsonRecord>, detail: JsonRecord) => boolean,
  timeoutMs: number,
  what: string,
) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const detail = await getThreadDetail(h, threadId);
    if (predicate(turnsOf(detail), detail)) return detail;
    await Bun.sleep(300);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${what}`);
};

const sleepRunning = (turns: ReadonlyArray<JsonRecord>) => {
  const turn = turns.at(-1);
  if (turn === undefined) return false;
  if (turn.status !== "running") {
    throw new Error(`The first turn ${String(turn.status)} before it could be steered`);
  }
  const tools = toolActivities(turn);
  return (
    tools.length >= 3 &&
    tools.some((a) => a.status === "running") &&
    String(turn.assistantMessage).length > 0 &&
    leakedProcesses(SLEEP_SECONDS).length > 0
  );
};

const turnText = (page: Page, turnId: string) =>
  page.eval(
    `document.querySelector(${js(`article[data-turn-id="${turnId}"]`)})?.textContent ?? ""`,
  );

const renderedProse = async (page: Page, turnId: string): Promise<ReadonlyArray<string>> => {
  const value = await page.eval(`(() => {
    const turn = document.querySelector(${js(`article[data-turn-id="${turnId}"]`)});
    if (!turn) return [];
    return [...turn.querySelectorAll("p, li, h1, h2, h3, h4")].map((el) => {
      const copy = el.cloneNode(true);
      for (const code of copy.querySelectorAll("code, pre")) code.replaceWith(" ");
      return copy.textContent ?? "";
    });
  })()`);
  return Array.isArray(value) ? value.map(String) : [];
};

export const runSteerLive = async (options: SteerLiveOptions) => {
  const { log, outDir } = options;
  NodeFS.mkdirSync(NodePath.join(outDir, "screens"), { recursive: true });
  const checks: Check[] = [];
  const timings: Record<string, number> = {};
  const check = (label: string, ok: boolean, detail?: unknown) => {
    checks.push({ label, ok, ...(detail === undefined ? {} : { detail: JSON.stringify(detail) }) });
    log(`   ${ok ? "✓" : "✗"} ${label}${ok ? "" : ` — ${JSON.stringify(detail)}`}`);
  };
  const h = await startHarness({
    web: options.web,
    home: "linked",
    startupProbes: true,
    keepTemp: options.keepTemp,
    log,
  });
  const clone = NodePath.join(outDir, "clone");
  let driver: Driver | null = null;
  let agentId: string | null = null;
  let threadId: string | null = null;
  const shot = (page: Page, name: string) =>
    page.screenshot(NodePath.join(outDir, "screens", `${name}.png`));
  try {
    await waitForProvider(h, "claude", log);
    const projectId = await createProject(h, cloneProject(clone));
    const agent = asRecord(
      await h.apiOk("POST", "/api/agents", {
        projectId,
        name: "Steer Probe",
        runtime: "local",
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
    agentId = getString(agent, "id", "agent");
    threadId = getString(agent, "primaryThreadId", "agent");
    const id = threadId;
    driver = Driver.launch();
    const page = await driver.newPage();
    await page.goto(`${h.webUrl}/agents/${agentId}`);
    await page.waitForSelector(COMPOSER, 30_000);
    await Bun.sleep(1_000);

    await typeInComposer(page, FIRST_PROMPT);
    await page.press("Enter");
    const inSleep = await pollThread(
      h,
      id,
      sleepRunning,
      300_000,
      "the first turn to be inside its sleep call",
    );
    await Bun.sleep(1_000);
    await installSummarySampler(page, getString(turnsOf(inSleep).at(-1) ?? {}, "id", "firstTurn"));
    await shot(page, "01-first-turn-running");

    await installBubbleSampler(page, STEER_PROMPT);
    await typeInComposer(page, STEER_PROMPT);
    await page.press("Enter");
    await Bun.sleep(250);
    await shot(page, "02-steered-immediately");
    const onTop = await bubbleOnTop(page, STEER_PROMPT);
    check("Steer bubble is on screen and unobscured right after Enter", onTop.visible, onTop);

    const interrupted = await pollThread(
      h,
      id,
      (turns) => turns.length >= 2 && turns.at(-2)?.status === "interrupted",
      30_000,
      "the superseded turn to settle as interrupted",
    );
    const oldTurn = turnsOf(interrupted).at(-2);
    const oldId = getString(oldTurn ?? {}, "id", "oldTurn");
    await shot(page, "03-old-turn-superseded");

    await pollThread(
      h,
      id,
      (turns) => {
        const turn = turns.at(-1);
        return turn !== undefined && toolActivities(turn).length >= 1;
      },
      180_000,
      "the steered turn's first tool call",
    );
    await shot(page, "04-steered-streaming");
    check(
      "Superseded run's child process was terminated",
      leakedProcesses(SLEEP_SECONDS).length === 0,
      leakedProcesses(SLEEP_SECONDS),
    );

    const settled = await pollThread(
      h,
      id,
      (turns, detail) =>
        asRecord(asRecord(detail.thread, "thread").status, "status").kind !== "running" &&
        turns.every((t) => t.status !== "running"),
      600_000,
      "the steered turn to settle",
    );
    await Bun.sleep(2_000);
    await shot(page, "05-settled");
    const turns = turnsOf(settled);
    const steered = turns.at(-1) ?? {};
    const steeredId = getString(steered, "id", "steeredTurn");
    const message = String(steered.assistantMessage);
    check("Steered message is its own new turn", turns.length === 2 && steeredId !== oldId, {
      turns: turns.length,
    });
    check("Steered turn carries the steer prompt", steered.userMessage === STEER_PROMPT);
    check("Superseded turn is interrupted with no error", turns[0]?.error === undefined, turns[0]);
    check("Steered turn completed", steered.status === "completed", {
      status: steered.status,
      error: steered.error,
    });
    const status = asRecord(asRecord(settled.thread, "thread").status, "status");
    check("Thread is idle after the steer", status.kind === "idle", status);

    const samples = await readBubbleSamples(page);
    timings.enterToBubbleMs = samples.latencyMs ?? -1;
    check(
      "Steer bubble appears within 500ms of Enter",
      samples.latencyMs !== null && samples.latencyMs < 500,
      samples,
    );
    check(
      "Steer bubble never disappears or duplicates",
      samples.frames > 10 && samples.missingFrames === 0 && samples.maxCopies === 1,
      samples,
    );

    const oldDom = String(await turnText(page, oldId));
    check("Old turn reads Stopped in the DOM", /Stopped/.test(oldDom) && !/Working/.test(oldDom), {
      text: oldDom.slice(0, 200),
    });

    const oldSummaries = await readSummarySamples(page);
    check(
      "Superseded turn never reads Worked while it is handed over",
      oldSummaries.length > 0 && oldSummaries.every((text) => !text.startsWith("Worked")),
      oldSummaries,
    );
    const liveSummary = await workSummary(page, steeredId);

    for (const [index, turn] of turns.entries()) {
      const text = String(turn.assistantMessage);
      const turnId = getString(turn, "id", "turn");
      const glued = gluedSentences(text);
      check(`Turn ${index + 1}: no glued sentences in stored text`, glued.length === 0, glued);
      const rendered = (await renderedProse(page, turnId)).flatMap(gluedSentences);
      check(`Turn ${index + 1}: no glued sentences in the DOM`, rendered.length === 0, rendered);
    }

    const sessionId = optString(asRecord(settled.thread, "thread"), "providerSessionId");
    const blocks = sessionId === undefined ? [] : sessionTextBlocks(sessionId);
    const spacing = unseparatedBlocks(message, blocks);
    check(
      "Steered turn separates every provider text block with a blank line",
      spacing.matched >= 2 && spacing.glued.length === 0,
      { sessionId, ...spacing },
    );

    const rows = await renderedProse(page, steeredId);
    check("Steered reply renders as several paragraphs", rows.length >= 3, { rows: rows.length });
    check("Zero console errors", page.consoleErrors().length === 0, page.consoleErrors());
    check("Zero failed network requests", page.diagnostics.network.length === 0, [
      ...page.diagnostics.network,
    ]);
    await page.goto(`${h.webUrl}/agents/${agentId}`);
    await page.waitForSelector(`article[data-turn-id="${steeredId}"]`, 30_000);
    await Bun.sleep(1_500);
    await shot(page, "06-after-reload");
    const reloadedSummary = await workSummary(page, steeredId);
    check(
      "Steered turn shows the same duration live and after a reload",
      liveSummary.startsWith("Worked for") && liveSummary === reloadedSummary,
      { liveSummary, reloadedSummary },
    );
    check(
      "Both turns survive a reload",
      (await page.count("article[data-turn-id]")) === 2,
      await page.count("article[data-turn-id]"),
    );
  } catch (err) {
    check("Run completed", false, err instanceof Error ? err.message : String(err));
  } finally {
    if (agentId !== null && threadId !== null) {
      await saveRunArtifacts({
        h,
        outDir,
        agentId,
        threadIds: [threadId],
        frictionReports: [],
        eventCount: 0,
      }).catch((err) => log(`could not save artifacts: ${String(err)}`));
      await h.api("DELETE", `/api/agents/${agentId}`);
    }
    await driver?.close();
    saveServerLogs(h, outDir);
    await h.stop();
    if (!options.keepTemp) NodeFS.rmSync(clone, { recursive: true, force: true });
  }
  const stderrPath = NodePath.join(outDir, "server.stderr.log");
  const stderr = NodeFS.existsSync(stderrPath) ? NodeFS.readFileSync(stderrPath, "utf8") : "";
  check("Server wrote nothing to stderr", stderr.trim() === "", stderr.slice(0, 1_000));
  leakedProcesses(SLEEP_SECONDS).forEach((p) => log(`leaked process: ${p}`));
  NodeFS.writeFileSync(
    NodePath.join(outDir, "steer-report.json"),
    `${JSON.stringify({ checks, timings }, null, 2)}\n`,
  );
  const failed = checks.filter((c) => !c.ok).length;
  log(`steer live: ${checks.length - failed}/${checks.length} checks passed`);
  return { ok: failed === 0 };
};
