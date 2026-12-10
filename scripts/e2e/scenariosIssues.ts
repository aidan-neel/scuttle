import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import { issueSheetSettled } from "./issueSheetKit.ts";
import { asRecord, getString } from "./json.ts";
import {
  FIXTURE_PR_URL,
  js,
  POPUP_OPEN,
  type Scenario,
  stubPrRead,
  succeeds,
} from "./scenarioKit.ts";

const DRAWER = "[data-issue-sheet]";
const DESCRIPTION_EDITOR = 'textarea[placeholder^="Write a description"]';

const drawerLinks: Scenario = {
  id: 20,
  name: "Issue drawer comment links with HoverCards",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const { agentId } = await createAgent(h, fx, "Drawer Agent");
    const base = `/api/agents/${agentId}/issues`;
    const target = asRecord(
      await h.apiOk("POST", base, { key: "QA-21", title: "Drawer link target" }),
      "issue",
    );
    const targetUri = `scuttle-issue://${getString(target, "id", "issue")}`;
    const host = asRecord(
      await h.apiOk("POST", base, {
        key: "QA-20",
        title: "Drawer link host",
        description: `Tracked in [the pull request](${FIXTURE_PR_URL}).`,
      }),
      "issue",
    );
    const worker = await createThread(h, fx, "Drawer linked worker");
    await waitForIdle(h, worker);
    await h.apiOk("POST", `${base}/${getString(host, "id", "issue")}/comments`, {
      body: [
        "Blocked by QA-21.",
        `Same as [the other one](${targetUri}) and ${targetUri}`,
        `Worker: scuttle-thread://${worker}`,
        `PR: ${FIXTURE_PR_URL}`,
      ].join("\n\n"),
    });

    await stubPrRead(page);
    await page.goto(ctx.url("/issues?issue=QA-20"));
    await page.waitForSelector('[aria-label="Close issue"]', 10_000);
    await page.waitFor(issueSheetSettled, 3_000);
    const issueLink = `${DRAWER} a[href="/issues?issue=QA-21"]`;
    await page
      .waitFor(`document.querySelectorAll(${js(issueLink)}).length >= 3`, 8_000)
      .catch(() => undefined);
    const issueLinks = await page.count(issueLink);
    check("Key, markdown link and bare URI all link to the issue", issueLinks === 3, {
      issueLinks,
    });
    const threadLink = `${DRAWER} a[href=${js(`/threads/${worker}`)}]`;
    check("Comment thread URI renders as a thread link", await page.exists(threadLink));
    const prLinks = await page.count(`${DRAWER} a[href=${js(FIXTURE_PR_URL)}]`);
    check("PR links render in description and comment", prLinks === 2, { prLinks });

    for (const [label, selector] of [
      ["issue", issueLink],
      ["thread", threadLink],
      ["PR", `${DRAWER} a[href=${js(FIXTURE_PR_URL)}]`],
    ] as const) {
      if (!(await page.exists(selector))) continue;
      await page.hover(selector);
      const open = await succeeds(page.waitFor(POPUP_OPEN, 3_000));
      check(`Hovering the drawer ${label} link opens a HoverCard`, open);
      if (label === "PR") await ctx.shot("drawer-comment-links");
      await page.moveAway();
      await Bun.sleep(400);
    }

    await page.domClick(`${DRAWER} a[href=${js(FIXTURE_PR_URL)}]`);
    await Bun.sleep(300);
    check(
      "Clicking a description link does not open the editor",
      !(await page.exists(DESCRIPTION_EDITOR)),
    );

    if (!(await page.exists(issueLink))) return;
    await page.click(issueLink);
    const switched = await succeeds(
      page.waitFor(
        `new URLSearchParams(location.search).get("issue") === "QA-21" && (document.querySelector("[data-issue-sheet]")?.textContent ?? "").includes("Drawer link target")`,
        5_000,
      ),
    );
    check("Clicking a comment issue link switches the drawer", switched);
  },
};

export const ISSUE_SCENARIOS: ReadonlyArray<Scenario> = [drawerLinks];
