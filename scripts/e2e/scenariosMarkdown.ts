import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createThread, waitForIdle } from "./fixtures.ts";
import { records } from "./json.ts";
import { js, openThread, type Scenario } from "./scenarioKit.ts";

const THEME_KEY = "scuttle.preferences.v1";

const TASK_REPLY = [
  "Status:",
  "",
  "- [x] Finished task",
  "- [ ] Open task with a label long enough to wrap onto a second line when the transcript column is narrow",
  "  - [x] Nested task",
  "- Plain point",
  "",
  "1. First step",
  "2. Second step",
].join("\n");

const probeTasks = `(() => {
  const reply = [...document.querySelectorAll("article[data-turn-id]")].at(-1);
  return [...reply.querySelectorAll("li")].map((item) => {
    const box = [...item.querySelectorAll("input[type=checkbox]")].find((el) => el.closest("li") === item);
    const label = item.querySelector(":scope > div > :first-child") ?? item;
    const range = document.createRange();
    range.selectNodeContents(label);
    const firstLine = range.getClientRects()[0];
    const boxRect = box?.getBoundingClientRect();
    return {
      text: label.textContent.trim(),
      checked: box ? box.checked : null,
      display: getComputedStyle(item).display,
      sameLine: box ? Math.abs(boxRect.top + boxRect.height / 2 - (firstLine.top + firstLine.height / 2)) <= 2 : null,
      beforeLabel: box ? boxRect.right <= firstLine.left : null,
    };
  });
})()`;

const taskLists: Scenario = {
  id: 62,
  name: "Markdown task lists render inline checkboxes instead of literal markers",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const replyPath = NodePath.join(h.tempRoot, "task-list.md");
    NodeFS.writeFileSync(replyPath, TASK_REPLY);

    const threadId = await createThread(h, fx, `Report [stream:${replyPath}]`);
    await waitForIdle(h, threadId);
    await page.resize(720, 800);
    await openThread(ctx, threadId);
    await page.waitFor(`document.body.innerText.includes("Second step")`, 10_000);

    const items = records(await page.eval(probeTasks), "items");
    const tasks = items.filter((item) => item.checked !== null);
    check(
      "Each task item renders one checkbox with its checked state",
      JSON.stringify(tasks.map((item) => item.checked)) === "[true,false,true]",
      items,
    );
    check(
      "Task labels show no literal [x] or [ ] markers",
      items.every((item) => !/\[[ x]\]/.test(String(item.text))),
      items.map((item) => item.text),
    );
    check(
      "Each checkbox sits before its label, centred on the label's first line",
      tasks.every((item) => item.sameLine === true && item.beforeLabel === true),
      tasks,
    );
    check(
      "Task items drop their bullet while plain and ordered items keep their markers",
      tasks.every((item) => item.display !== "list-item") &&
        items.filter((item) => item.checked === null).every((item) => item.display === "list-item"),
      items.map((item) => item.display),
    );
    await ctx.shot("dark");

    await page.eval(
      `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "daylight" }))`,
    );
    await openThread(ctx, threadId);
    await page.waitFor(`document.body.innerText.includes("Second step")`, 10_000);
    const light = records(await page.eval(probeTasks), "items");
    check(
      "The light theme keeps checkboxes inline with their labels",
      light.filter((item) => item.checked !== null).every((item) => item.sameLine === true),
      light,
    );
    await ctx.shot("light");
    await page.eval("localStorage.clear()");
  },
};

export const MARKDOWN_SCENARIOS: ReadonlyArray<Scenario> = [taskLists];
