import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "./cdpDriver.ts";
import {
  createAgent,
  createThread,
  getThreadDetail,
  threadOf,
  waitForIdle,
  waitForRunning,
} from "./fixtures.ts";
import { asRecord, getString, records } from "./json.ts";
import { js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";
import {
  bringMachineOnline,
  linkMachine,
  openSettings,
  setTheme,
  signUp,
} from "./scenariosConnectAccount.ts";
import { delegateFromCaptain } from "./scenariosCrew.ts";

const DIALOG = '[role="dialog"]';
const SUBMIT = `${DIALOG} button[type="submit"]`;
const COMPOSER = "[data-composer-input]";
const FOLDER = `${DIALOG} input[aria-label="Folder on build-box"]`;
const PENDING = "[data-pending-move]";
const FAILED = '[data-pending-move="failed"]';
const MOVED = "[data-environment-handoff]";
const FULL_DISK = "/mnt/full/repo";
const SYNCED_THREAD = "synced-thread";
const THEMES = ["obsidian", "daylight"] as const;

const shown = (page: Page, selector: string, text: string, timeoutMs = 20_000) =>
  succeeds(
    page.waitFor(
      `document.querySelector(${js(selector)})?.textContent?.includes(${js(text)}) === true`,
      timeoutMs,
    ),
  );

const clickIn = async (page: Page, selector: string, text: string) => {
  const picked = await page.pick(selector, { text, exact: true });
  if (picked === null) throw new Error(`No ${selector} reads "${text}".`);
  await page.click(picked);
};

/** Switches the open page as a change in another tab would, so an open dialog stays open. */
const showTheme = async (ctx: ScenarioContext, theme: string) => {
  await setTheme(ctx, theme);
  await ctx.page.eval(
    `dispatchEvent(new StorageEvent("storage", { key: "scuttle.preferences.v1" }))`,
  );
};

const shootThemes = async (ctx: ScenarioContext, name: string) => {
  for (const theme of THEMES) {
    await showTheme(ctx, theme);
    await Bun.sleep(350);
    await ctx.shot(`${theme}-${name}`);
  }
  await showTheme(ctx, "obsidian");
};

const openMoveFrom = async (ctx: ScenarioContext, path: string, menu: string) => {
  const { page } = ctx;
  await page.goto(ctx.url(path));
  await page.waitForSelector(COMPOSER, 30_000);
  await page.click(`button[aria-label=${js(menu)}]`);
  await page.waitForSelector('[role="menu"]', 5_000);
  await clickIn(page, '[role="menuitem"]', "Move to another machine…");
  await page.waitForSelector(DIALOG, 5_000);
  await Bun.sleep(400);
};

export const giveFolder = async (page: Page, folder = "/home/ada/repo") => {
  await page.waitForSelector(FOLDER, 10_000);
  await page.focus(FOLDER);
  await page.type(folder);
  await page.waitFor(`document.querySelector(${js(SUBMIT)})?.disabled === false`, 10_000);
};

const environmentOf = async (ctx: ScenarioContext, threadId: string) =>
  threadOf(await getThreadDetail(ctx.h, threadId)).environment;

const moveWithWorkers = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const lead = await createAgent(h, fx, "Harbor");
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
    prompt: "Plan the invoice work",
  });
  await waitForIdle(h, lead.primaryThreadId);
  await delegateFromCaptain(ctx, lead, "Fix invoice rounding", "Round once [slow:90]");
  await delegateFromCaptain(ctx, lead, "Add export tests", "Cover the CSV export [slow:90]");
  const draft = join(fx.repoDir, "invoice-notes.md");
  writeFileSync(draft, "Round at the end.\n");

  try {
    await openMoveFrom(ctx, `/bots/${lead.agentId}`, "Harbor options");
    check(
      "The only reachable machine is already chosen",
      await shown(page, '[role="radio"][aria-checked="true"]', "build-box"),
    );
    check(
      "The dialog says the workers keep running here",
      await shown(page, DIALOG, "2 workers keep running on this machine and still report back."),
    );
    check(
      "The dialog says uncommitted files stay here",
      await shown(page, DIALOG, "1 uncommitted file stays on this machine."),
    );
    await giveFolder(page);
    await shootThemes(ctx, "running-work");

    await page.resize(390, 780);
    await Bun.sleep(400);
    const overflow = await page.eval(
      `document.querySelector(${js(DIALOG)}).scrollWidth > document.querySelector(${js(DIALOG)}).clientWidth`,
    );
    check("The dialog fits a phone-width window", overflow === false);
    await shootThemes(ctx, "narrow");
    await page.resize(1440, 960);

    await page.focus(SUBMIT);
    await page.press("Enter");
    const moving = await shown(page, SUBMIT, "Moving…", 3_000);
    if (moving) await ctx.shot("obsidian-moving");
    await page.waitForGone(DIALOG, 30_000);
    check(
      "Running workers don't hold the move back",
      (await environmentOf(ctx, lead.primaryThreadId)) !== undefined,
    );
  } finally {
    rmSync(draft, { force: true });
  }
};

const queueAndCancel = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const threadId = await createThread(h, fx, "Draft the release notes [slow:22]");
  await waitForRunning(h, threadId);
  const queue = async () => {
    await openMoveFrom(ctx, `/threads/${threadId}`, "Thread options");
    await giveFolder(page);
    await clickIn(page, `${DIALOG} button`, "Move after this turn");
    await page.waitForGone(DIALOG, 5_000);
    return shown(page, PENDING, "Moves to build-box when this turn ends");
  };

  check("A move picked during a turn waits in the chat", await queue());
  await shootThemes(ctx, "queued");
  await clickIn(page, `${PENDING} button`, "Cancel");
  check("Cancel drops the waiting move", await succeeds(page.waitForGone(PENDING, 5_000)));

  check("The move can be queued again", await queue());
  await waitForIdle(h, threadId, 40_000);
  check(
    "The move happens once the turn ends",
    await shown(page, MOVED, "Moved to build-box", 30_000),
  );
  await shootThemes(ctx, "moved");
  await page.click(`${MOVED} button`);
  await Bun.sleep(300);
  await shootThemes(ctx, "moved-open");
};

const failAndRetry = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const idle = await createThread(h, fx, "Quarterly report");
  await waitForIdle(h, idle);
  await openMoveFrom(ctx, `/threads/${idle}`, "Thread options");
  await giveFolder(page, FULL_DISK);
  await page.click(SUBMIT);
  check(
    "A failed move says the thread is still here, and why",
    (await shown(page, `${DIALOG} [role="alert"]`, "Still on this machine.")) &&
      (await shown(page, `${DIALOG} [role="alert"]`, "no space left")),
  );
  check("The dialog offers to try again", await shown(page, SUBMIT, "Try again"));
  check("The thread stayed put", (await environmentOf(ctx, idle)) === undefined);
  await shootThemes(ctx, "failed");
  await page.press("Escape");
  await page.waitForGone(DIALOG, 5_000);

  const busy = await createThread(h, fx, "Tidy the changelog [slow:8]");
  await waitForRunning(h, busy);
  await openMoveFrom(ctx, `/threads/${busy}`, "Thread options");
  await giveFolder(page, FULL_DISK);
  await page.click(SUBMIT);
  await page.waitForGone(DIALOG, 5_000);
  check(
    "A queued move that fails says why in the chat",
    await shown(page, FAILED, "no space left", 40_000),
  );
  await shootThemes(ctx, "failed-after-turn");
  await clickIn(page, `${FAILED} button`, "Try again");
  check(
    "Trying again in the chat reports the new answer",
    await shown(page, FAILED, "no space left", 20_000),
  );
  await page.waitFor(`!document.querySelector(${js(`${FAILED} button`)})?.disabled`, 20_000);
  await clickIn(page, `${FAILED} button`, "Stay here");
  check("Stay here clears the failed move", await succeeds(page.waitForGone(PENDING, 5_000)));
};

/** Answers with a thread that Connect holds for build-box, which the Connect stub doesn't store. */
const stubSyncedThread = (page: Page, environmentId: string) => {
  const at = new Date(Date.now() - 9 * 60_000).toISOString();
  const model = { providerId: "claude", providerKind: "claude", model: "claude-opus-5-6" };
  const thread = {
    id: SYNCED_THREAD,
    title: "Trace the slow import",
    projectName: "repo",
    cloudProjectId: null,
    environmentId,
    environmentName: "build-box",
    cwd: "/home/ada/repo",
    runtime: "local",
    branch: "main",
    modelSelection: model,
    runtimeMode: "auto",
    interactionMode: "default",
    status: { kind: "idle" },
    settledAt: null,
    activeSummary: null,
    agentId: null,
    pinnedAt: null,
    archivedAt: null,
    unreadAt: null,
    handoffs: [],
    bindingVersion: 1,
    createdAt: at,
    updatedAt: at,
    deletedAt: null,
  };
  const turn = {
    threadId: thread.id,
    turnId: "synced-turn",
    seq: 1,
    userMessage: "Why does the nightly import take an hour?",
    assistantMessage: "Each row opens its own transaction. Batching them brings it under a minute.",
    finalReport: null,
    status: "completed",
    errorMessage: null,
    modelSelection: model,
    usage: null,
    costUsd: null,
    createdAt: at,
    completedAt: at,
    updatedAt: at,
  };

  return page.addInitScript(`(() => {
    const real = window.fetch.bind(window);
    const answers = {
      "/api/cloud/threads": ${js({ threads: [thread], syncedAt: at })},
      ${js(`/api/cloud/threads/${SYNCED_THREAD}`)}: ${js({ thread, turns: [turn] })},
      "/api/cloud/agents": ${js({ agents: [], syncedAt: at })},
    };
    window.fetch = (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : String(input), location.href);
      return pathname in answers ? Promise.resolve(Response.json(answers[pathname])) : real(input, init);
    };
  })()`);
};

const continueWhileOffline = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.goto(ctx.url(`/threads/${SYNCED_THREAD}`));
  check(
    "An offline machine's conversation offers to continue here",
    await shown(page, "body", "build-box is offline"),
  );
  await shootThemes(ctx, "offline");
  await clickIn(page, "button", "Move to this machine");
  await page.waitForSelector(DIALOG, 5_000);
  check(
    "The dialog says newer work stays behind and running workers still report back",
    await shown(
      page,
      DIALOG,
      "Schedules and pull request watches follow, and running workers report back once it’s online.",
    ),
  );
  await Bun.sleep(400);
  await shootThemes(ctx, "offline-dialog");
  await page.press("Escape");
  await page.waitForGone(DIALOG, 5_000);
};

/** The refusals this scenario asks for aren't failures of the page. */
const forgetRefusedMoves = ({ diagnostics }: Page) => {
  const others = diagnostics.network.filter(
    ({ url, reason }) => !(url.endsWith("/environment-move") && reason === "HTTP 400"),
  );
  diagnostics.network.splice(0, diagnostics.network.length, ...others);
};

const orchestratorStays = async (ctx: ScenarioContext) => {
  const { h, page, check } = ctx;
  const created = await h.apiOk("POST", "/api/agents", {
    kind: "orchestrator",
    name: "Conductor",
    startOnboarding: false,
  });
  const { id } = created as { readonly id: string };
  await page.goto(ctx.url(`/bots/${id}`));
  await page.waitForSelector(COMPOSER, 30_000);
  await page.click('button[aria-label="Conductor options"]');
  await page.waitForSelector('[role="menu"]', 5_000);
  check(
    "An orchestrator is never offered a move",
    (await page.pick('[role="menuitem"]', { text: "Move to another machine…" })) === null,
  );
  await page.press("Escape");
};

const moveMachine: Scenario = {
  id: 106,
  name: "Move to another machine: running workers, queue and cancel, failure and retry",
  run: async (ctx) => {
    const { h, page } = ctx;
    await page.resize(1440, 960);
    await h.apiOk("POST", "/api/cloud/signout", {});
    await signUp(ctx, "move-machine@example.com");
    await openSettings(ctx, "environments", "Machines");
    const { pollSecret } = await linkMachine(ctx);
    const list = asRecord(await h.apiOk("GET", "/api/cloud/environments"), "environments");
    const machine = records(list.environments, "environments").find((e) => e.name === "build-box");
    if (machine === undefined) throw new Error("build-box isn't linked.");
    await stubSyncedThread(page, getString(machine, "id"));
    await continueWhileOffline(ctx);
    await bringMachineOnline(ctx, pollSecret);
    await setTheme(ctx, "obsidian");

    try {
      await failAndRetry(ctx);
      forgetRefusedMoves(page);
      await queueAndCancel(ctx);
      await orchestratorStays(ctx);
      await moveWithWorkers(ctx);
    } finally {
      // Unlinks build-box, which nothing answers for, so later scenarios don't fail on polling it.
      await h.apiOk("POST", "/api/cloud/signout", {});
    }
  },
};

export const MOVE_MACHINE_SCENARIOS: ReadonlyArray<Scenario> = [moveMachine];
