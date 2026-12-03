import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createThread, threadOf, waitForIdle } from "./fixtures.ts";
import { asRecord, getString, optString, records } from "./json.ts";
import { js, type Scenario } from "./scenarioKit.ts";

const PREFIX_INPUT = '[aria-label="Branch prefix"]';
const SETUP_MARKER = ".e2e-setup-ran";

const worktreeAndProjectSettings: Scenario = {
  id: 18,
  name: "Worktree settings and Project Setup (thread code + setup script)",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const before = asRecord(await h.apiOk("GET", "/api/worktree-settings"), "worktreeSettings");
    const originalPrefix = getString(before, "branchPrefix", "worktreeSettings");
    try {
      await page.goto(ctx.url("/settings/git"));
      await page.waitForSelector(PREFIX_INPUT, 20_000);
      await page.waitFor(
        `document.querySelector(${js(PREFIX_INPUT)})?.value === ${js(originalPrefix)}`,
        8_000,
      );
      check(
        "Settings → Git shows a Worktrees group",
        await page.exists('[aria-label="Worktree folder"]'),
      );
      await page.focus(PREFIX_INPUT);
      await page.press("a", ["Control"]);
      await page.type("e2e-pre/");
      const save = await page.pick("button", { text: "Save", exact: true });
      check("Editing the prefix reveals a Save button", save !== null);
      if (save !== null) await page.click(save);
      const saved = await page
        .waitFor(`!document.body.innerText.includes("Saving…")`, 8_000)
        .then(() => true)
        .catch(() => false);
      const after = asRecord(await h.apiOk("GET", "/api/worktree-settings"), "worktreeSettings");
      check(
        "Branch prefix persisted to the server",
        saved && after.branchPrefix === "e2e-pre/",
        after,
      );
      await page.goto(ctx.url("/settings/git"));
      await page.waitForSelector(PREFIX_INPUT, 20_000);
      const reloaded = await page
        .waitFor(`document.querySelector(${js(PREFIX_INPUT)})?.value === "e2e-pre/"`, 8_000)
        .then(() => true)
        .catch(() => false);
      check("Branch prefix survives a reload", reloaded);
      await ctx.shot("worktree-settings");
      const prefixed = await createThread(h, fx, "Prefixed worktree", { runtime: "worktree" });
      const prefixedThread = threadOf(await waitForIdle(h, prefixed));
      check(
        "New worktree branches use the saved prefix",
        String(prefixedThread.branch).startsWith("e2e-pre/"),
        prefixedThread.branch,
      );
    } finally {
      await h.apiOk("PATCH", "/api/worktree-settings", { branchPrefix: originalPrefix });
    }

    try {
      await page.goto(ctx.url("/settings/projects"));
      await page.waitFor(
        `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Setup")`,
        20_000,
      );
      const setup = await page.pick("button", { text: "Setup", exact: true });
      if (setup === null) throw new Error("Project Setup button not found");
      await page.click(setup);
      await page.waitForSelector('[role="dialog"] input[placeholder="SCUT"]', 5_000);
      await page.focus('[role="dialog"] input[placeholder="SCUT"]');
      await page.press("a", ["Control"]);
      await page.type("qae");
      const codeValue = await page.eval(
        `document.querySelector('[role="dialog"] input[placeholder="SCUT"]')?.value`,
      );
      check("Thread code input normalizes to uppercase", codeValue === "QAE", codeValue);
      await page.focus('[role="dialog"] textarea');
      await page.type(`echo ran > ${SETUP_MARKER}`);
      await ctx.shot("project-setup");
      const submit = await page.pick('[role="dialog"] button[type="submit"]', {
        text: "Save",
        exact: true,
      });
      if (submit === null) throw new Error("Project Setup Save button not found");
      await page.click(submit);
      const closed = await page
        .waitForGone('[role="dialog"] input[placeholder="SCUT"]', 8_000)
        .then(() => true)
        .catch(() => false);
      check("Project Setup dialog closes after Save", closed);
      const projects = records(await h.apiOk("GET", "/api/projects"), "projects");
      const project = projects.find((p) => p.id === fx.projectId);
      check(
        "Thread code and setup script persisted on the project",
        project?.threadCode === "QAE" &&
          project.worktreeSetupScript === `echo ran > ${SETUP_MARKER}`,
        { threadCode: project?.threadCode, script: project?.worktreeSetupScript },
      );
      const listed = await page
        .waitFor(`document.body.innerText.includes("QAE")`, 5_000)
        .then(() => true)
        .catch(() => false);
      check("Projects list shows the thread code", listed);

      const scripted = await createThread(h, fx, "Setup script worktree", { runtime: "worktree" });
      const scriptedThread = threadOf(await waitForIdle(h, scripted));
      const scriptedPath = optString(scriptedThread, "worktreePath") ?? "";
      check(
        "Setup script ran in the new worktree",
        scriptedPath.length > 0 && NodeFS.existsSync(NodePath.join(scriptedPath, SETUP_MARKER)),
        scriptedPath,
      );
      const parent = await createThread(h, fx, "Delegation key parent");
      await waitForIdle(h, parent);
      const delegation = asRecord(
        await h.apiOk("POST", `/api/threads/${parent}/delegations`, {
          title: "Keyed worker",
          brief: "report back",
        }),
        "delegation",
      );
      const key = optString(delegation, "key") ?? "";
      check("New delegation keys use the project thread code", /^QAE-\d+$/.test(key), key);
      const child = optString(delegation, "childThreadId");
      if (child !== undefined) await waitForIdle(h, child, 20_000).catch(() => undefined);
    } finally {
      await h.apiOk("PATCH", `/api/projects/${fx.projectId}`, {
        threadCode: null,
        worktreeSetupScript: null,
      });
    }
  },
};

export const WORKTREE_SETTINGS_SCENARIOS: ReadonlyArray<Scenario> = [worktreeAndProjectSettings];
