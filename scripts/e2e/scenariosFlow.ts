import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  createAgent,
  createThread,
  gitWorktrees,
  threadOf,
  threadStatus,
  turnsOf,
  waitForIdle,
  waitForRunning,
  waitForThread,
} from "./fixtures.ts";
import { asRecord, getArray, getString, optString, records } from "./json.ts";
import {
  bodyIncludes,
  COMPOSER,
  js,
  openThread,
  POPUP_OPEN,
  type Scenario,
  STUB_PR_TITLE,
  stubPrRead,
  succeeds,
  TAB,
  typeInComposer,
} from "./scenarioKit.ts";

const realPath = (path: string) => NodeFS.realpathSync(path);

const agentDeletion: Scenario = {
  id: 8,
  name: "Agent deletion leaves zero orphans in SQLite",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const { agentId, primaryThreadId } = await createAgent(h, fx, "Doomed Agent");
    const base = `/api/agents/${agentId}`;
    await h.apiOk("POST", `${base}/memories`, {
      category: "fact",
      title: "Doomed memory",
      content: "remember me",
    });
    const issue = asRecord(
      await h.apiOk("POST", `${base}/issues`, { title: "Doomed issue" }),
      "issue",
    );
    const issueId = getString(issue, "id", "issue");
    await h.apiOk("POST", `${base}/issues/${issueId}/comments`, { body: "doomed comment" });
    await h.apiOk("POST", `${base}/delegations`, {
      role: "small",
      kind: "task",
      title: "Doomed worker",
      brief: "finish quickly",
    });
    await h.apiOk("PUT", "/api/model-tiers", {
      scope: { kind: "agent", agentId },
      config: { medium: fx.model },
    });
    const checkIn = await h.api("POST", `${base}/checkins`, {});
    if (checkIn.status >= 400) ctx.note(`check-in endpoint returned ${checkIn.status}`);
    const detail = asRecord(await h.apiOk("GET", base), "agentDetail");
    const childIds = records(getArray(detail, "delegations"), "delegations").map((d) =>
      getString(d, "childThreadId"),
    );
    check("Fixture created a delegation child thread", childIds.length > 0, { childIds });
    for (const child of childIds) await waitForIdle(h, child, 20_000).catch(() => undefined);
    await waitForIdle(h, primaryThreadId, 20_000).catch(() => undefined);

    const removed = await h.api("DELETE", base);
    check("DELETE /api/agents/:id succeeds", removed.status === 204, removed);
    const threadIds = [primaryThreadId, ...childIds];
    const db = h.sqlite();
    try {
      const count = (sql: string, ...params: string[]) => {
        const row = db.query(sql).get(...params);
        return row !== null && typeof row === "object" && "n" in row && typeof row.n === "number"
          ? row.n
          : -1;
      };
      for (const table of [
        "agents",
        "agent_memories",
        "agent_memories_fts",
        "agent_issues",
        "agent_issue_activities",
        "agent_delegations",
        "agent_delegation_questions",
        "agent_checkins",
      ]) {
        const column = table === "agents" ? "id" : "agent_id";
        const n = count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, agentId);
        check(`No orphaned rows in ${table}`, n === 0, { rows: n });
      }
      const assigned = count(
        "SELECT COUNT(*) AS n FROM agent_issues WHERE assignee_agent_id = ?",
        agentId,
      );
      check("No issues still assigned to the deleted agent", assigned === 0, { rows: assigned });
      const tiers = count(
        "SELECT COUNT(*) AS n FROM model_tier_configs WHERE scope_key = ? OR target_id = ?",
        `agent:${agentId}`,
        agentId,
      );
      check("No orphaned model tier config", tiers === 0, { rows: tiers });
      const placeholders = threadIds.map(() => "?").join(",");
      const threads = count(
        `SELECT COUNT(*) AS n FROM threads WHERE id IN (${placeholders})`,
        ...threadIds,
      );
      check("Primary + delegated threads deleted", threads === 0, { rows: threads, threadIds });
      const turns = count(
        `SELECT COUNT(*) AS n FROM turns WHERE thread_id IN (${placeholders})`,
        ...threadIds,
      );
      check("No orphaned turns", turns === 0, { rows: turns });
      const fk = db.query("PRAGMA foreign_key_check").all();
      check("PRAGMA foreign_key_check is clean", fk.length === 0, fk.slice(0, 5));
    } finally {
      db.close();
    }
    await page.goto(ctx.url("/"));
    await page.waitForSelector('[aria-label="New agent"]', 20_000);
    await Bun.sleep(500);
    const visible = await page.eval(`document.body.innerText.includes("Doomed Agent")`);
    check("Deleted agent gone from UI", visible === false);
  },
};

const hiddenWorkers: Scenario = {
  id: 9,
  name: "Worker/delegated threads hidden from sidebar and top bar until clicked",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const parent = await createThread(h, fx, "Parent of hidden worker");
    await waitForIdle(h, parent);
    const delegation = asRecord(
      await h.apiOk("POST", `/api/threads/${parent}/delegations`, {
        title: "Hidden worker",
        brief: "work quietly [slow:2]",
      }),
      "delegation",
    );
    const child = getString(delegation, "childThreadId", "delegation");
    const workerLabels = ["Hidden worker", optString(delegation, "key")].filter(
      (label): label is string => label !== undefined,
    );
    await openThread(ctx, parent);
    await Bun.sleep(800);
    check(
      "Worker thread absent from sidebar",
      !(await page.exists(`li[data-thread-id=${js(child)}]`)),
    );
    const tabTexts = await page.eval(
      `[...document.querySelectorAll(${js(TAB)})].map((t) => t.textContent.trim())`,
    );
    const tabs = Array.isArray(tabTexts) ? tabTexts.map(String) : [];
    check(
      "Worker thread absent from top-bar tabs",
      !tabs.some((t) => workerLabels.some((label) => t.includes(label))),
      tabs,
    );
    await ctx.shot("worker-hidden");
    await waitForIdle(h, child);
    await waitForThread(
      h,
      parent,
      (detail) => {
        const turns = turnsOf(detail);
        return (
          threadStatus(detail) === "idle" &&
          turns.length >= 2 &&
          turns.every((turn) => turn.status !== "running")
        );
      },
      30_000,
    );
    await page.waitForSelector('[data-crew-row="done"]', 10_000);
    await Bun.sleep(400);
    await page.click('[data-crew-row="done"] [data-crew-header] button[aria-expanded]');
    const workerLink = `[data-crew-row] [aria-label="Workers"] a[href=${js(`/threads/${child}`)}]`;
    const linkShown = await succeeds(page.waitForSelector(workerLink, 5_000));
    check("Parent thread exposes a clickable worker entry", linkShown);
    if (!linkShown) return;
    await Bun.sleep(600);
    await page.click(workerLink);
    await page.waitFor(`location.pathname === ${js(`/threads/${child}`)}`, 10_000);
    await Bun.sleep(600);
    const afterTabs = await page.eval(
      `[...document.querySelectorAll(${js(TAB)})].map((t) => t.textContent.trim())`,
    );
    const after = Array.isArray(afterTabs) ? afterTabs.map(String) : [];
    check(
      "Worker appears in top bar after it is clicked",
      after.some((t) => workerLabels.some((label) => t.includes(label))),
      { after, workerLabels },
    );
    await ctx.shot("worker-opened");
  },
};

const inlineLinks: Scenario = {
  id: 10,
  name: "Inline PR/subagent/issue links, HoverCards, ?issue= drawer",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const { agentId } = await createAgent(h, fx, "Link Agent");
    await h.apiOk("POST", `/api/agents/${agentId}/issues`, {
      key: "QA-7",
      title: "Linked fixture issue",
    });
    const worker = await createThread(h, fx, "Linked subagent thread");
    await waitForIdle(h, worker);
    const id = await createThread(h, fx, `Show links [links] [thread:${worker}]`);
    await waitForIdle(h, id);
    await stubPrRead(page);
    await openThread(ctx, id);
    const pr = 'a[href="https://github.com/scuttle-e2e/fixture/pull/42"]';
    const prText = await page.text(pr);
    check("PR URL renders as compact #42 link", prText !== null && prText.includes("#42"), prText);
    if (prText !== null) {
      await page.hover(pr);
      const popup = await succeeds(page.waitFor(POPUP_OPEN, 3_000));
      check("Hovering PR link opens HoverCard", popup);
      check(
        "PR HoverCard shows the PR title",
        await succeeds(bodyIncludes(page, STUB_PR_TITLE, 3_000)),
      );
      await ctx.shot("pr-hover");
      await page.moveAway();
      await Bun.sleep(400);
      await page.click(pr);
      const close = '[aria-label="Close pull request"]';
      await page.waitForSelector(close, 3_000);
      const title = await page.text('[data-crew-rail-slot] aside[aria-label="Pull request"] h3');
      check("Thread PR opens the rail with the PR title", title === STUB_PR_TITLE, title);
      await page.waitFor(
        `(() => {
        const slot = document.querySelector("[data-crew-rail-slot]");
        return slot && Math.abs(slot.getBoundingClientRect().right - slot.parentElement.getBoundingClientRect().right) < 1;
      })()`,
        3000,
      );
      await ctx.shot("thread-pr-rail");
      await page.click(close);
      await page.waitFor(`!document.querySelector(${js(close)})`, 3_000);
    }
    const threadLink = `a[href=${js(`/threads/${worker}`)}]`;
    check("Subagent thread link renders inline", await page.exists(threadLink));
    if (await page.exists(threadLink)) {
      await page.hover(threadLink);
      const popup = await succeeds(page.waitFor(POPUP_OPEN, 3_000));
      check("Hovering subagent link opens HoverCard", popup);
      await page.moveAway();
      await Bun.sleep(400);
    }
    const issue = 'a[href="/issues?issue=QA-7"]';
    check("Issue key renders as ?issue= link", await page.exists(issue));
    if (!(await page.exists(issue))) return;
    await page.hover(issue);
    const issuePopup = await succeeds(page.waitFor(POPUP_OPEN, 3_000));
    check("Hovering issue link opens HoverCard", issuePopup);
    await page.click(issue);
    const navigated = await succeeds(
      page.waitFor(
        `location.pathname === "/issues" && new URLSearchParams(location.search).get("issue") === "QA-7"`,
        8_000,
      ),
    );
    check(
      "Clicking issue link navigates to /issues?issue=QA-7",
      navigated,
      await page.eval("location.href"),
    );
    const drawer = await succeeds(page.waitForSelector('[aria-label="Close issue"]', 5_000));
    check("Issue detail drawer opens", drawer);
    check(
      "Drawer shows the issue title",
      await succeeds(bodyIncludes(page, "Linked fixture issue", 3_000)),
    );
    await ctx.shot("issue-drawer");
  },
};

const midRunSteering: Scenario = {
  id: 11,
  name: "Mid-run steering creates a visible user turn and interrupts the old one",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const id = await createThread(h, fx, "Steering base");
    await waitForIdle(h, id);
    await openThread(ctx, id);
    await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: "long running work [slow:12]" });
    await waitForRunning(h, id);
    await bodyIncludes(page, "long running work");
    await typeInComposer(page, "steer via ui");
    await page.press("Enter");
    const visible = await succeeds(bodyIncludes(page, "steer via ui", 5_000));
    check("Steer message shows as a user turn immediately", visible);
    await ctx.shot("steered");
    const detail = await waitForIdle(h, id, 30_000);
    const turns = turnsOf(detail);
    const slow = turns.find((t) => String(t.userMessage).includes("long running work"));
    const steer = turns.find((t) => t.userMessage === "steer via ui");
    check("Old turn marked interrupted", slow?.status === "interrupted", { status: slow?.status });
    check(
      "Steer turn completed as its own turn",
      steer?.status === "completed" && steer.id !== slow?.id,
      { status: steer?.status },
    );
    const domTurns = await page.eval(
      `[...document.querySelectorAll("[data-turn-id]")].filter((el) => el.innerText.includes("steer via ui")).map((el) => el.getAttribute("data-turn-id"))`,
    );
    check(
      "Steer renders in exactly one turn element distinct from the old turn",
      Array.isArray(domTurns) && domTurns.length === 1 && domTurns[0] !== slow?.id,
      domTurns,
    );
    const editorWarnings = page.diagnostics.console.filter((e) =>
      e.text.startsWith("updateEditorSync"),
    );
    check("Sending with Enter logs no editor warning", editorWarnings.length === 0, editorWarnings);
  },
};

const midRunChanges: Scenario = {
  id: 12,
  name: "Mid-run model/runtime/branch changes allowed and applied next turn",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    Bun.spawnSync(["git", "-C", fx.repoDir, "branch", "-f", "e2e-feature"]);
    const id = await createThread(h, fx, "Mid-run changes");
    await waitForIdle(h, id);
    await openThread(ctx, id);
    await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: "busy [slow:5]" });
    await waitForRunning(h, id);
    await Bun.sleep(500);
    const disabled = await page.eval(`(() => {
      const bar = document.querySelector(${js(COMPOSER)})?.closest("form, section, div.max-w-composer")?.parentElement ?? document;
      const pickers = [
        ["Fake Fast", (b) => b.textContent.trim().startsWith("Fake Fast")],
        ["Location: main, local checkout", (b) => b.getAttribute("aria-label")?.startsWith("Location: main, local checkout") === true],
      ];
      return pickers.map(([label, matches]) => {
        const btn = [...bar.querySelectorAll("button")].find(matches);
        return { label, found: !!btn, disabled: !!btn && (btn.disabled || btn.getAttribute("aria-disabled") === "true" || btn.hasAttribute("data-disabled")) };
      });
    })()`);
    const pickers = records(disabled, "pickers");
    for (const picker of pickers) {
      check(
        `"${String(picker.label)}" picker enabled while running`,
        picker.found === true && picker.disabled === false,
        picker,
      );
    }
    const model = await h.api("PATCH", `/api/threads/${id}`, {
      modelSelection: { ...fx.model, model: "fake-slow" },
    });
    check("Model change accepted mid-run", model.status < 400, model);
    await bodyIncludes(page, "Handoff pending: Fake Slow");
    const branch = await h.api("PATCH", `/api/threads/${id}`, { branch: "e2e-feature" });
    check("Branch change accepted mid-run", branch.status < 400, branch);
    const runtime = await h.api("PATCH", `/api/threads/${id}`, { runtime: "worktree" });
    check("Runtime change accepted mid-run", runtime.status < 400, runtime);
    const settled = await waitForIdle(h, id, 30_000);
    const busy = turnsOf(settled).find((t) => String(t.userMessage).includes("busy"));
    check(
      "Running turn kept its original model",
      String(busy?.assistantMessage).includes("model=fake-fast"),
      busy?.assistantMessage,
    );
    await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: "after changes" });
    const next = await waitForIdle(h, id, 30_000);
    const last = turnsOf(next).at(-1);
    check(
      "Next turn uses the new model",
      String(last?.assistantMessage).includes("model=fake-slow"),
      last?.assistantMessage,
    );
    const thread = threadOf(next);
    check(
      "Next turn runs on the new runtime",
      thread.runtime === "worktree" && optString(thread, "worktreePath") !== undefined,
      { runtime: thread.runtime, worktreePath: thread.worktreePath },
    );
    await ctx.shot("after-changes");
    await bodyIncludes(page, "Handed off to Fake Slow");
    await page.waitForGone("[data-handoff-pending]", 5_000);

    await h.apiOk("PATCH", `/api/threads/${id}`, { modelSelection: fx.model });
    await bodyIncludes(page, "Handoff pending: Fake Fast");
    await openThread(ctx, id);
    await bodyIncludes(page, "Handoff pending: Fake Fast");
    await h.apiOk("PATCH", `/api/threads/${id}`, {
      modelSelection: { ...fx.model, model: "fake-slow" },
    });
    await page.waitForGone("[data-handoff-pending]", 5_000);
    await h.apiOk("POST", `/api/threads/${id}/compact`, {});
    await bodyIncludes(page, "Context compacted");
  },
};

const worktreeFlow: Scenario = {
  id: 13,
  name: "Worktree creation, handoff, and cleanup",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const id = await createThread(h, fx, "Worktree flow", { runtime: "worktree" });
    const created = threadOf(await waitForIdle(h, id));
    const worktreePath = optString(created, "worktreePath");
    check("Worktree path recorded on thread", worktreePath !== undefined, created);
    if (worktreePath === undefined) return;
    check("Worktree exists on disk", NodeFS.existsSync(worktreePath));
    check(
      "Worktree lives under the isolated temp root (no ~/.scuttle pollution)",
      realPath(worktreePath).startsWith(realPath(h.tempRoot)),
      worktreePath,
    );
    const registered = gitWorktrees(fx.repoDir).map(realPath);
    check("git worktree list includes it", registered.includes(realPath(worktreePath)), registered);
    check(
      "Thread branch is a scuttle/* branch",
      getString(created, "branch").startsWith("scuttle/"),
      created.branch,
    );
    check(
      "Thread cwd is the worktree",
      realPath(getString(created, "cwd")) === realPath(worktreePath),
    );
    await openThread(ctx, id);
    const chip = await page.eval(
      `[...document.querySelectorAll("button")].some((b) => b.textContent.trim().startsWith("Worktree"))`,
    );
    check("Composer runtime chip shows Worktree", chip === true);
    await ctx.shot("worktree-thread");

    await h.apiOk("PATCH", `/api/threads/${id}`, { runtime: "local" });
    await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: "handoff to local" });
    const local = threadOf(await waitForIdle(h, id));
    check(
      "Handoff to local runs in the project root",
      realPath(getString(local, "cwd")) === realPath(fx.repoDir),
      local.cwd,
    );
    await h.apiOk("PATCH", `/api/threads/${id}`, { runtime: "worktree" });
    await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: "handoff back to worktree" });
    const back = threadOf(await waitForIdle(h, id));
    const backCwd = getString(back, "cwd");
    check(
      "Handoff back reuses a live worktree",
      NodeFS.existsSync(backCwd) && realPath(backCwd) !== realPath(fx.repoDir),
      backCwd,
    );

    const removed = await h.api("DELETE", `/api/threads/${id}`);
    check("Thread delete succeeds", removed.status === 204, removed);
    await Bun.sleep(1_000);
    const paths = new Set([worktreePath, backCwd].filter((p) => p !== fx.repoDir));
    for (const path of paths) {
      check(`Worktree directory cleaned up (${NodePath.basename(path)})`, !NodeFS.existsSync(path));
    }
    const remaining = gitWorktrees(fx.repoDir).filter((p) => paths.has(p));
    check("No stale git worktrees remain", remaining.length === 0, remaining);
    const detail = await h.api("GET", `/api/threads/${id}`);
    check("Thread gone after delete", detail.status === 404, detail.status);
  },
};

export const FLOW_SCENARIOS: ReadonlyArray<Scenario> = [
  agentDeletion,
  hiddenWorkers,
  inlineLinks,
  midRunSteering,
  midRunChanges,
  worktreeFlow,
];
