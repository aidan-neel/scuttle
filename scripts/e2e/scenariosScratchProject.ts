import * as NodePath from "node:path";
import { threadOf, waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { CHECKOUT, COMPOSER, js, LOCATION, type Scenario, typeInComposer } from "./scenarioKit.ts";

const PROJECT_PICKER = '[aria-label^="Project:"]';
const GIT_DOORS = `[...document.querySelectorAll("button[aria-label]")].map((button) => button.getAttribute("aria-label")).filter((label) => /^(Changes|Pull request|Merge request)/.test(label))`;
const GIT_REQUESTS = `performance.getEntriesByType("resource").map((entry) => entry.name).filter((url) => /\\/api\\/.*(\\/git\\/|\\/branches|\\/worktree)/.test(url))`;

const openProjectPicker = async (page: Parameters<Scenario["run"]>[0]["page"]) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.click(PROJECT_PICKER);
    const opened = await page
      .waitForSelector('[role="menuitemradio"]', 2_000)
      .then(() => true)
      .catch(() => false);
    if (opened) return;
  }
  throw new Error("The project picker did not open");
};

const noProjectThread: Scenario = {
  id: 87,
  name: "Scratch: a No project thread starts without a folder and shows no Git controls",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await page.goto(ctx.url("/"));
    await page.waitForSelector(COMPOSER, 20_000);
    await page.eval(
      `localStorage.clear(); localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify(fx.model))})`,
    );
    await page.goto(ctx.url("/"));
    await page.waitForSelector(PROJECT_PICKER, 20_000);
    await openProjectPicker(page);
    const option = await page.pick('[role="menuitemradio"]', { text: "No project", exact: true });
    check("The project picker offers No project", option !== null);
    if (option === null) return;
    await page.click(option);
    await page.waitForGone('[role="menuitemradio"]', 5_000);
    await page.waitFor(
      `document.querySelector(${js(PROJECT_PICKER)})?.getAttribute("aria-label") === "Project: No project"`,
      8_000,
    );
    await Bun.sleep(400);
    check(
      "New thread without a project hides the checkout and folder chips",
      (await page.eval(
        `document.querySelector(${js(CHECKOUT)}) === null && !document.querySelector("[data-composer-tray]")?.textContent.includes("Local folder")`,
      )) === true,
    );
    await ctx.shot("home-no-project");
    await page.eval("performance.clearResourceTimings()");

    await typeInComposer(page, "Scratch thread 87");
    await page.press("Enter");
    await page.waitFor(
      `location.pathname.startsWith("/threads/") && !location.pathname.startsWith("/threads/pending-")`,
      15_000,
    );
    const threadId = String(await page.eval("location.pathname")).slice("/threads/".length);
    const thread = threadOf(await waitForIdle(h, threadId));
    const scratch = asRecord(await h.apiOk("POST", "/api/projects/scratch", {}), "scratch");
    const again = asRecord(await h.apiOk("POST", "/api/projects/scratch", {}), "scratch again");
    try {
      check(
        "The thread lives in the one reusable No project folder",
        thread.projectId === scratch.id &&
          again.id === scratch.id &&
          scratch.isScratch === true &&
          scratch.name === "No project",
        { thread: thread.projectId, scratch: scratch.id, again: again.id },
      );
      check(
        "It runs locally in the managed scratch folder",
        thread.runtime === "local" && thread.cwd === NodePath.join(h.dataDir, "scratch"),
        { runtime: thread.runtime, cwd: thread.cwd },
      );

      await page.waitForSelector(COMPOSER, 15_000);
      await typeInComposer(page, "Follow-up 87");
      await page.press("Enter");
      await Bun.sleep(500);
      await waitForIdle(h, threadId);
      await Bun.sleep(800);
      check(
        "The thread composer shows no branch or worktree location",
        (await page.eval(`document.querySelector(${js(LOCATION)}) === null`)) === true,
      );
      const gitDoors = await page.eval(GIT_DOORS);
      check(
        "The thread offers no Changes or Pull request panel",
        Array.isArray(gitDoors) && gitDoors.length === 0,
        gitDoors,
      );
      const gitRequests = await page.eval(GIT_REQUESTS);
      check(
        "No Git, branch, or worktree request was made",
        Array.isArray(gitRequests) && gitRequests.length === 0,
        gitRequests,
      );
      await ctx.shot("thread-no-project");
    } finally {
      await h.api("DELETE", `/api/projects/${String(scratch.id)}`);
    }
  },
};

export const SCRATCH_PROJECT_SCENARIOS: ReadonlyArray<Scenario> = [noProjectThread];
