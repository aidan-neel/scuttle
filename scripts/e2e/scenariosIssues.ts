import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import { asRecord, getString } from "./json.ts";
import { js, POPUP_OPEN, type Scenario, stubPrRead } from "./scenarioKit.ts";

const PR_URL = "https://github.com/scuttle-e2e/fixture/pull/42";
const DRAWER = "aside";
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
        description: `Tracked in [the pull request](${PR_URL}).`,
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
        `PR: ${PR_URL}`,
      ].join("\n\n"),
    });

    await stubPrRead(page);
    await page.goto(ctx.url("/issues?issue=QA-20"));
    await page.waitForSelector('[aria-label="Close detail"]', 10_000);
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
    const prLinks = await page.count(`${DRAWER} a[href=${js(PR_URL)}]`);
    check("PR links render in description and comment", prLinks === 2, { prLinks });

    for (const [label, selector] of [
      ["issue", issueLink],
      ["thread", threadLink],
      ["PR", `${DRAWER} a[href=${js(PR_URL)}]`],
    ] as const) {
      if (!(await page.exists(selector))) continue;
      await page.hover(selector);
      const open = await page
        .waitFor(POPUP_OPEN, 3_000)
        .then(() => true)
        .catch(() => false);
      check(`Hovering the drawer ${label} link opens a HoverCard`, open);
      if (label === "PR") await ctx.shot("drawer-comment-links");
      await page.moveAway();
      await Bun.sleep(400);
    }

    await page.domClick(`${DRAWER} a[href=${js(PR_URL)}]`);
    await Bun.sleep(300);
    check(
      "Clicking a description link does not open the editor",
      !(await page.exists(DESCRIPTION_EDITOR)),
    );

    if (!(await page.exists(issueLink))) return;
    await page.click(issueLink);
    const switched = await page
      .waitFor(
        `new URLSearchParams(location.search).get("issue") === "QA-21" && [...document.querySelectorAll("aside")].some((el) => el.querySelector('[aria-label="Close detail"]') !== null && (el.textContent ?? "").includes("Drawer link target"))`,
        5_000,
      )
      .then(() => true)
      .catch(() => false);
    check("Clicking a comment issue link switches the drawer", switched);
  },
};

export const ISSUE_SCENARIOS: ReadonlyArray<Scenario> = [drawerLinks];
