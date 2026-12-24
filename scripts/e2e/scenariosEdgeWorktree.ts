import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { rmWithRetry } from "../compile-desktop-shared.ts";
import {
  addWorktree,
  createThread,
  getThreadDetail,
  initGitRepo,
  threadOf,
  waitForIdle,
  waitForThread,
} from "./fixtures.ts";
import { asRecord, getRecord, type JsonRecord, optString } from "./json.ts";
import {
  chooseLocationTab,
  clickRowAction,
  findRow,
  js,
  LOCATION,
  LOCATION_POPUP,
  moveToNewWorktree,
  openLocation,
  openThread,
  rowActions,
  rowText,
  type Scenario,
  succeeds,
} from "./scenarioKit.ts";

const SETUP_NOTICE = "[data-worktree-setup-notice]";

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
  name: "Edge: main and in-use worktrees refuse deletion, and a dirty one needs a confirmed force remove",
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
    await chooseLocationTab(page, LOCATION_POPUP, "Worktree");
    await findRow(page, LOCATION_POPUP, "e2e-dirty-27", "Worktrees");
    const mainRow = await rowText(page, LOCATION_POPUP, NodePath.basename(fx.repoDir), "Worktrees");
    check("Main checkout is not offered as a worktree", mainRow === "", mainRow);
    const busyActions = await rowActions(page, LOCATION_POPUP, "e2e-busy-27", "Worktrees");
    const busyRow = await rowText(page, LOCATION_POPUP, "e2e-busy-27", "Worktrees");
    check(
      "Worktree used by another thread shows its thread count and no remove action",
      busyRow.includes("1 thread") && busyActions.length === 0,
      { busyRow, busyActions },
    );
    const dirtyRow = await rowText(page, LOCATION_POPUP, "e2e-dirty-27", "Worktrees");
    check(
      "Dirty worktree no thread uses keeps its Uncommitted badge",
      dirtyRow.includes("Uncommitted"),
      dirtyRow,
    );
    await ctx.shot("guards");

    const discard = "Discard changes and remove worktree e2e-dirty-27";
    const dirtyActions = await rowActions(page, LOCATION_POPUP, "e2e-dirty-27", "Worktrees");
    check(
      "Dirty worktree offers a discard-and-remove action",
      dirtyActions.includes(discard),
      dirtyActions,
    );
    await clickRowAction(page, LOCATION_POPUP, "e2e-dirty-27", discard, "Worktrees");
    await page.waitFor(
      `[...document.querySelectorAll('[role="dialog"]')].some((d) => d.innerText.includes(${js(dirty)}))`,
      5_000,
    );
    const dialogText = await page.eval(
      `[...document.querySelectorAll('[role="dialog"]')].find((d) => d.innerText.includes(${js(dirty)}))?.innerText ?? ""`,
    );
    check(
      "Discard confirmation names the branch and warns about uncommitted changes",
      String(dialogText).includes("e2e-dirty-27") &&
        String(dialogText).includes("uncommitted changes"),
      dialogText,
    );
    const cancelFocused = await succeeds(
      page.waitFor(`document.activeElement?.textContent === "Cancel"`, 2_000),
    );
    const focused = await page.eval(`document.activeElement?.outerHTML.slice(0, 120) ?? "none"`);
    check("Discard confirmation opens with Cancel focused", cancelFocused, focused);
    await ctx.shot("discard-confirm");
    check("Dirty worktree is still on disk before confirming", NodeFS.existsSync(dirty));

    const confirm = await page.pick('[role="dialog"] button', {
      text: "Discard & remove",
      exact: true,
    });
    if (confirm === null) throw new Error('Discard confirmation has no "Discard & remove" button');
    await page.click(confirm);
    const gone = await succeeds(
      page.waitFor(
        `document.querySelector(${js(LOCATION_POPUP)}) !== null && document.querySelector(${js(`${LOCATION_POPUP} [aria-label=${js(discard)}]`)}) === null`,
        10_000,
      ),
    );
    check(
      "Confirmed discard removes the dirty worktree from the list and disk",
      gone && !NodeFS.existsSync(dirty),
      { gone, exists: NodeFS.existsSync(dirty) },
    );
    await page.press("Escape");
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
      await moveToNewWorktree(page, "e2e/setup-ui-28");
      const shown = await succeeds(page.waitForSelector(SETUP_NOTICE, 15_000));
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
      const dismissed = await succeeds(page.waitForGone(SETUP_NOTICE, 5_000));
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

const missingWorktree: Scenario = {
  id: 57,
  name: "Edge: a deleted worktree shows as missing, blocks sends, and recovers into a new or recreated worktree",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const gone = addWorktree(fx, h, "e2e-gone-57");
    const id = await createThread(h, fx, "Missing worktree 57", {
      runtime: "worktree",
      worktreePath: gone,
    });
    await waitForIdle(h, id);
    // Scuttle reads Git status after a turn, and on Windows that locks the folder for a moment.
    await rmWithRetry(gone);

    const status = asRecord(await h.apiOk("GET", `/api/threads/${id}/worktree`), "worktree status");
    check(
      "Status reports the worktree as attached but missing",
      status.attached === true && status.exists === false && status.path === gone,
      status,
    );
    const send = await h.api("POST", `/api/threads/${id}/turns`, { prompt: "Still there?" });
    const sendError = JSON.stringify(send.body);
    check(
      "Sending to the missing worktree fails with a recovery hint",
      send.status >= 400 && sendError.includes("no longer exists") && sendError.includes("local"),
      { status: send.status, body: send.body },
    );

    await openThread(ctx, id);
    const missingChip = `${LOCATION}[aria-label*=", worktree missing"]`;
    const flagged = await succeeds(page.waitForSelector(missingChip, 8_000));
    const warningIcon = await page.eval(
      `Boolean(document.querySelector(${js(`${missingChip} svg.text-warning`)}))`,
    );
    check("Location chip says the worktree is missing", flagged);
    check("Location chip swaps in a warning icon", warningIcon === true, warningIcon);

    await openLocation(page);
    const row = await findRow(page, LOCATION_POPUP, "e2e-gone-57", "Worktrees");
    const missingRow = await rowText(page, LOCATION_POPUP, "e2e-gone-57", "Worktrees");
    check(
      "The thread's worktree row is tagged Missing, disabled, and offers no recreate",
      missingRow.includes("Missing") &&
        (await page.exists(`${row}:disabled`)) &&
        !(await page.exists(`${LOCATION_POPUP} [aria-label="Recreate worktree"]`)),
      missingRow,
    );
    await ctx.shot("missing-worktree");
    await chooseLocationTab(page, LOCATION_POPUP, "Local");
    check(
      "The Local tab offers to move the thread to the local checkout",
      (await rowText(page, LOCATION_POPUP, "Move this thread to the local checkout")) !== "",
    );

    await moveToNewWorktree(page, "e2e/recovered-57");
    const moved = threadOf(
      await waitForThread(
        h,
        id,
        (detail) => threadOf(detail).branch === "e2e/recovered-57",
        15_000,
      ),
    );
    await page.waitForGone(missingChip, 15_000);
    const movedPath = optString(moved, "worktreePath") ?? "";
    check(
      "New worktree… recovers the thread into a worktree that exists",
      moved.branch === "e2e/recovered-57" && movedPath !== gone && NodeFS.existsSync(movedPath),
      { branch: moved.branch, worktreePath: movedPath },
    );
    await ctx.shot("recovered");

    const managedId = await createThread(h, fx, "Managed worktree 57", { runtime: "worktree" });
    await waitForIdle(h, managedId);
    const managed = threadOf(await getThreadDetail(h, managedId));
    const managedPath = optString(managed, "worktreePath") ?? "";
    await rmWithRetry(managedPath);
    await openThread(ctx, managedId);
    await page.waitForSelector(missingChip, 8_000);
    await openLocation(page);
    await clickRowAction(
      page,
      LOCATION_POPUP,
      NodePath.basename(managedPath),
      "Recreate worktree",
      "Worktrees",
    );
    await page.waitForGone(LOCATION_POPUP, 15_000);
    await page.waitForSelector(`${LOCATION}[aria-label$=", worktree"]`, 15_000);
    const restored = threadOf(await getThreadDetail(h, managedId));
    check(
      "Recreate worktree restores a Scuttle worktree at its path on its own branch",
      restored.branch === managed.branch &&
        restored.worktreePath === managedPath &&
        NodeFS.existsSync(managedPath),
      { before: managed.branch, after: restored.branch, worktreePath: restored.worktreePath },
    );
    await ctx.shot("recreated");
  },
};

export const EDGE_WORKTREE_SCENARIOS: ReadonlyArray<Scenario> = [
  worktreeGuards,
  failingSetupScript,
  offlineOrigin,
  missingWorktree,
];
