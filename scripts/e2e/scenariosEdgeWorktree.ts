import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Page } from "./cdpDriver.ts";
import { createThread, getThreadDetail, initGitRepo, threadOf, waitForIdle } from "./fixtures.ts";
import { asRecord, getRecord, type JsonRecord, optString } from "./json.ts";
import { js, openThread, type Scenario } from "./scenarioKit.ts";
import { addWorktree } from "./scenariosWorktree.ts";

const LOCATION = '[aria-label^="Location:"]';
const LOCATION_POPUP = '[aria-label="Thread location"]';
const SETUP_NOTICE = "[data-worktree-setup-notice]";

const openLocation = async (page: Page) => {
  await page.waitForGone(LOCATION_POPUP, 10_000);
  await page.click(LOCATION);
  await page.waitForSelector(LOCATION_POPUP, 5_000);
  await Bun.sleep(250);
};

const clickPopupButton = async (page: Page, text: string) => {
  await page.waitFor(
    `[...document.querySelectorAll(${js(`${LOCATION_POPUP} button`)})].some((b) => b.textContent.includes(${js(text)}) && !b.disabled)`,
    8_000,
  );
  const button = await page.pick(`${LOCATION_POPUP} button`, { text });
  if (button === null) throw new Error(`Popup button "${text}" not found`);
  await page.click(button);
};

const rowText = async (page: Page, needle: string): Promise<string> => {
  const value = await page.eval(`(() => {
    const rows = [...document.querySelectorAll(${js(`${LOCATION_POPUP} [data-worktree-row]`)})];
    return rows.find((r) => r.innerText.includes(${js(needle)}))?.innerText ?? "";
  })()`);
  return typeof value === "string" ? value : "";
};

const removeStatus = async (
  ctx: Parameters<Scenario["run"]>[0],
  path: string,
  force: boolean,
): Promise<{ readonly status: number; readonly error: string }> => {
  const res = await ctx.h.api("DELETE", `/api/projects/${ctx.fx.projectId}/worktrees`, {
    path,
    force,
  });
  const body = res.body !== null && typeof res.body === "object" ? asRecord(res.body, "err") : {};
  return { status: res.status, error: optString(body, "error") ?? "" };
};

const worktreeGuards: Scenario = {
  id: 27,
  name: "Edge: main, in-use and dirty worktrees refuse deletion in Manage worktrees and the API",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const busy = addWorktree(fx, h, "e2e-busy-27");
    const dirty = addWorktree(fx, h, "e2e-dirty-27");
    NodeFS.writeFileSync(NodePath.join(dirty, "README.md"), "dirty edge 27\n");
    const holder = await createThread(h, fx, "Busy worktree holder 27", {
      runtime: "worktree",
      worktreePath: busy,
    });
    await waitForIdle(h, holder);
    const viewer = await createThread(h, fx, "Worktree guard viewer 27");
    await waitForIdle(h, viewer);

    const main = await removeStatus(ctx, fx.repoDir, true);
    check("API refuses to remove the main checkout with 400", main.status === 400, main);
    const inUse = await removeStatus(ctx, busy, true);
    check(
      "API refuses an in-use worktree with 409 even with force",
      inUse.status === 409 && inUse.error.includes("Busy worktree holder 27"),
      inUse,
    );
    const dirtyRes = await removeStatus(ctx, dirty, false);
    check(
      "API refuses a dirty worktree with 409 and explains force",
      dirtyRes.status === 409 && dirtyRes.error.includes("uncommitted changes"),
      dirtyRes,
    );
    check(
      "Guarded worktrees are still on disk",
      NodeFS.existsSync(busy) && NodeFS.existsSync(dirty),
    );

    await openThread(ctx, viewer);
    await openLocation(page);
    await clickPopupButton(page, "Manage worktrees");
    await page.waitFor(
      `document.querySelector(${js(LOCATION_POPUP)})?.innerText.includes("e2e-dirty-27")`,
      8_000,
    );
    const mainRow = await rowText(page, NodePath.basename(fx.repoDir));
    check("Main checkout row is guarded", mainRow.includes("Main checkout"), mainRow);
    const busyRow = await rowText(page, "e2e-busy-27");
    check(
      "Worktree used by another thread shows In use (not a Remove button)",
      busyRow.includes("In use") && !busyRow.includes("Remove"),
      busyRow,
    );
    const busyTitle = await page.eval(`(() => {
      const row = [...document.querySelectorAll(${js(`${LOCATION_POPUP} [data-worktree-row]`)})]
        .find((r) => r.innerText.includes("e2e-busy-27"));
      return row?.querySelector("[data-worktree-guard]")?.getAttribute("title") ?? "";
    })()`);
    check(
      "In-use badge names the thread holding the worktree",
      String(busyTitle).includes("Busy worktree holder 27"),
      busyTitle,
    );
    const dirtyRow = await rowText(page, "e2e-dirty-27");
    check(
      "Dirty worktree shows an Uncommitted badge instead of Remove",
      dirtyRow.includes("Uncommitted") && !dirtyRow.includes("Remove"),
      dirtyRow,
    );
    const guarded = [NodePath.basename(fx.repoDir), "e2e-busy-27", "e2e-dirty-27"];
    const removeButtons = await page.eval(
      `${js(guarded)}.filter((label) => document.querySelector(${js(`${LOCATION_POPUP} [aria-label="Remove worktree `)} + label + '"]')).length`,
    );
    check("No Remove buttons offered for guarded worktrees", removeButtons === 0, removeButtons);
    await ctx.shot("guards");
    await page.press("Escape");
    NodeFS.writeFileSync(NodePath.join(dirty, "README.md"), "# Scuttle E2E fixture\n");
  },
};

const failingSetupScript: Scenario = {
  id: 28,
  name: "Edge: a failing worktree setup script is surfaced after handoff (UI + API)",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const script = "echo setup-out; echo setup-err >&2; exit 2";
    await h.apiOk("PATCH", `/api/projects/${fx.projectId}`, { worktreeSetupScript: script });
    try {
      const apiThread = await createThread(h, fx, "Setup failure via API 28");
      await waitForIdle(h, apiThread);
      const res = await h.api("POST", `/api/threads/${apiThread}/worktree/handoff`, {
        branch: "e2e/setup-api-28",
        startFromOrigin: false,
      });
      const body = asRecord(res.body, "handoff");
      const setup: JsonRecord = res.status === 200 ? getRecord(body, "setup", "handoff") : {};
      check(
        "API handoff succeeds and reports setup exitCode 2 with stdout and stderr",
        res.status === 200 &&
          setup.exitCode === 2 &&
          setup.timedOut === false &&
          String(setup.output).includes("setup-out") &&
          String(setup.output).includes("setup-err"),
        { status: res.status, setup },
      );

      const id = await createThread(h, fx, "Setup failure via UI 28");
      await waitForIdle(h, id);
      await openThread(ctx, id);
      await openLocation(page);
      await clickPopupButton(page, "Move to new worktree");
      await page.waitForSelector(`${LOCATION_POPUP} input`, 5_000);
      await page.focus(`${LOCATION_POPUP} input`);
      await page.type("e2e/setup-ui-28");
      const origin = `${LOCATION_POPUP} [aria-label="Start from origin"]`;
      const originOn = await page.eval(
        `document.querySelector(${js(origin)})?.getAttribute("aria-checked") === "true"`,
      );
      if (originOn === true) await page.click(origin);
      await clickPopupButton(page, "Create and move");
      const shown = await page
        .waitForSelector(SETUP_NOTICE, 15_000)
        .then(() => true)
        .catch(() => false);
      const notice = shown ? ((await page.text(SETUP_NOTICE)) ?? "") : "";
      check(
        "UI shows a setup-script warning with the exit code and output excerpt",
        shown &&
          notice.includes("exit code 2") &&
          notice.includes("setup-err") &&
          notice.includes("setup-out"),
        notice,
      );
      const moved = threadOf(await getThreadDetail(h, id));
      check(
        "Thread still moved into the new worktree",
        moved.runtime === "worktree" && moved.branch === "e2e/setup-ui-28",
        { runtime: moved.runtime, branch: moved.branch },
      );
      await ctx.shot("setup-warning");
      const dismiss = `${SETUP_NOTICE} [aria-label="Dismiss setup warning"]`;
      if (await page.exists(dismiss)) await page.click(dismiss);
      const dismissed = await page
        .waitForGone(SETUP_NOTICE, 5_000)
        .then(() => true)
        .catch(() => false);
      check("Setup warning can be dismissed", dismissed);
    } finally {
      await h.apiOk("PATCH", `/api/projects/${fx.projectId}`, { worktreeSetupScript: null });
    }
  },
};

const offlineOrigin: Scenario = {
  id: 30,
  name: "Edge: startFromOrigin with an unreachable origin falls back to the local branch",
  run: async (ctx) => {
    const { h, fx, check } = ctx;
    const repo = initGitRepo(NodePath.join(h.tempRoot, "offline-origin-30"));
    Bun.spawnSync(
      ["git", "remote", "add", "origin", "file:///nonexistent/scuttle-missing-origin.git"],
      { cwd: repo },
    );
    const project = asRecord(await h.apiOk("POST", "/api/projects", { path: repo }), "project");
    const projectId = String(project.id);
    try {
      const started = Date.now();
      const res = await h.api("POST", "/api/threads", {
        projectId,
        prompt: "Offline origin worktree 30",
        runtime: "worktree",
        branch: "main",
        startFromOrigin: true,
        modelSelection: fx.model,
        runtimeMode: "full-access",
      });
      const thread = res.status === 201 ? threadOf(res.body) : {};
      const worktreePath = optString(thread, "worktreePath") ?? "";
      check(
        "New worktree thread with startFromOrigin succeeds against a missing origin",
        res.status === 201 && worktreePath.length > 0 && NodeFS.existsSync(worktreePath),
        { status: res.status, body: res.status === 201 ? worktreePath : res.body },
      );
      check("Creation did not hang on the unreachable origin", Date.now() - started < 15_000, {
        ms: Date.now() - started,
      });
      if (typeof thread.id === "string") await waitForIdle(h, thread.id);

      const local = await h.apiOk("POST", "/api/threads", {
        projectId,
        prompt: "Offline origin handoff 30",
        runtime: "local",
        branch: "main",
        modelSelection: fx.model,
        runtimeMode: "full-access",
      });
      const localId = String(threadOf(local).id);
      await waitForIdle(h, localId);
      const handoff = await h.api("POST", `/api/threads/${localId}/worktree/handoff`, {
        branch: "e2e/offline-30",
        startFromOrigin: true,
      });
      const result = handoff.status === 200 ? asRecord(handoff.body, "handoff") : {};
      check(
        "Handoff with startFromOrigin falls back and reports startedFromOrigin: false",
        handoff.status === 200 &&
          result.startedFromOrigin === false &&
          result.branch === "e2e/offline-30",
        { status: handoff.status, startedFromOrigin: result.startedFromOrigin, body: handoff.body },
      );
    } finally {
      await h.api("DELETE", `/api/projects/${projectId}`);
    }
  },
};

export const EDGE_WORKTREE_SCENARIOS: ReadonlyArray<Scenario> = [
  worktreeGuards,
  failingSetupScript,
  offlineOrigin,
];
