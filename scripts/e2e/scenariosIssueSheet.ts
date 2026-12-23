import { createAgent } from "./fixtures.ts";
import { issueSheetSettled } from "./issueSheetKit.ts";
import { asArray, asRecord, getString } from "./json.ts";
import { COMPOSER_HISTORY_KEY, js, type Scenario, succeeds } from "./scenarioKit.ts";

const SHEET = "[data-issue-sheet]";
const COMMENT = `${SHEET} [data-composer-input]`;
const FAIL_KEY = "e2eFailActivities";
const FAIL_COMMENT_KEY = "e2eFailComments";

const failRequestsWhileFlagged = `(() => {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (sessionStorage.getItem(${JSON.stringify(FAIL_KEY)}) === "1" && url.includes("/activities")) {
      return Response.json({ error: "stubbed failure" }, { status: 500 });
    }
    if (sessionStorage.getItem(${JSON.stringify(FAIL_COMMENT_KEY)}) === "1" && url.endsWith("/comments")) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      return Response.json({ error: "stubbed failure" }, { status: 500 });
    }
    return real(input, init);
  };
})()`;

const waitTrue = (promise: Promise<unknown>) =>
  promise.then(
    () => true,
    () => false,
  );

const sheetText = `document.querySelector(${js(SHEET)})?.textContent ?? ""`;
const commentText = `(() => { const el = document.querySelector(${js(COMMENT)}); return el && "value" in el ? String(el.value ?? "") : (el?.textContent ?? ""); })()`;
const activeInSheet = `document.querySelector(${js(SHEET)})?.contains(document.activeElement) === true`;

const issueSheet: Scenario = {
  id: 53,
  name: "Issue sheet keeps drafts, steps the column and recovers from errors",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    // Workers from earlier scenarios leave tracking issues in review on the shared board.
    for (const leftover of asArray(await h.apiOk("GET", "/api/issues"), "issues")) {
      const issue = asRecord(leftover, "issue");
      if (issue.state !== "in_review") continue;
      const agentId = getString(issue, "agentId", "issue");
      const issueId = getString(issue, "id", "issue");
      await h.apiOk("PATCH", `/api/agents/${agentId}/issues/${issueId}`, {
        state: "done",
        actor: "agent",
      });
    }
    const harbor = await createAgent(h, fx, "Harbor Sheet");
    const quill = await createAgent(h, fx, "Quill Sheet");
    const create = async (agentId: string, body: Record<string, unknown>) =>
      asRecord(await h.apiOk("POST", `/api/agents/${agentId}/issues`, body), "issue");
    const first = await create(harbor.agentId, {
      key: "SH-1",
      title: "First in review",
      state: "in_review",
      priority: "urgent",
      description: "Original description",
    });
    await create(harbor.agentId, { key: "SH-2", title: "Second in review", state: "in_review" });
    await create(harbor.agentId, {
      key: "SH-3",
      title: "Owned by Harbor, assigned to Quill",
      state: "todo",
      assignee: { kind: "agent", agentId: quill.agentId },
    });
    const harborDup = await create(harbor.agentId, { key: "DUP-1", title: "Harbor duplicate" });
    await create(quill.agentId, { key: "DUP-1", title: "Quill duplicate" });
    const firstId = getString(first, "id", "issue");
    const issuePath = `/api/agents/${harbor.agentId}/issues/${firstId}`;

    await page.addInitScript(failRequestsWhileFlagged);
    await page.goto(ctx.url("/issues?issue=NOPE-99"));
    const missing = await succeeds(
      page.waitFor(`(${sheetText}).includes("No issue named NOPE-99")`, 10_000),
    );
    check("An unknown issue link says the issue was not found", missing);
    await ctx.shot("not-found");

    await page.eval(`sessionStorage.setItem(${js(FAIL_KEY)}, "1")`);
    await page.goto(ctx.url("/issues?issue=SH-1"));
    await page.waitFor(`(${sheetText}).includes("First in review")`, 10_000);
    const focused = await waitTrue(page.waitFor(activeInSheet, 3_000));
    check("Opening the sheet moves focus into it", focused);
    const header = String(await page.eval(sheetText));
    check("The header shows the column position", header.includes("1 of 2 in In review"), header);
    const sheetName = await page.eval(
      `document.getElementById(document.querySelector(${js(SHEET)})?.getAttribute("aria-labelledby") ?? "")?.textContent`,
    );
    check(
      "The sheet is named by the issue title alone",
      sheetName === "First in review",
      sheetName,
    );
    await page.focus(SHEET);
    await page.press("a", ["Control"]);
    const selected = String(await page.eval("window.getSelection()?.toString() ?? ''"));
    check("Ctrl+A on the sheet does not select the page behind it", selected === "", selected);
    const failed = await waitTrue(
      page.waitFor(`(${sheetText}).includes("Activity did not load.")`, 6_000),
    );
    check("A failed activity request shows an error instead of a skeleton", failed);
    await page.waitFor(issueSheetSettled, 5_000);
    await ctx.shot("activity-error");
    await page.eval(`sessionStorage.removeItem(${js(FAIL_KEY)})`);
    const retry = await page.pick(`${SHEET} button`, { text: "Try again" });
    if (retry !== null) await page.click(retry);
    const recovered = await waitTrue(
      page.waitFor(
        `!(${sheetText}).includes("Activity did not load.") && (${sheetText}).includes("Created issue")`,
        6_000,
      ),
    );
    check("Try again recovers the activity list", recovered);

    await page.focus(COMMENT);
    await page.type("Draft for SH-1");
    await Bun.sleep(400);
    const second = await page.pick("[data-issue-card]", { text: "Second in review" });
    if (second !== null) await page.click(second);
    await page.waitFor(`(${sheetText}).includes("Second in review")`, 5_000);
    const sheetsDuringSwap = await page.count(SHEET);
    check("Switching issues keeps one sheet", sheetsDuringSwap === 1, { sheetsDuringSwap });
    const cardFocus = await waitTrue(page.waitFor(activeInSheet, 3_000));
    check("Clicking a card while the sheet is open moves focus into it", cardFocus);
    const backToFirst = await page.pick("[data-issue-card]", { text: "First in review" });
    if (backToFirst !== null) await page.click(backToFirst);
    const draftKept = await succeeds(
      page.waitFor(`(${commentText}).includes("Draft for SH-1")`, 5_000),
    );
    check("The comment draft survives switching issues", draftKept);

    await page.focus(COMMENT);
    await page.press("Enter");
    const posted = await succeeds(
      page.waitFor(
        `[...document.querySelectorAll(${js(`${SHEET} [data-activity-id]`)})].some((el) => el.textContent.includes("Draft for SH-1"))`,
        8_000,
      ),
    );
    check("Enter sends the comment", posted);
    const commentVisible = await page.eval(`(() => {
      const el = [...document.querySelectorAll(${js(`${SHEET} [data-activity-id]`)})].find((node) => node.textContent.includes("Draft for SH-1"));
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight;
    })()`);
    check("The new comment scrolls into view", commentVisible === true);

    await page.focus(COMMENT);
    await page.press("ArrowUp");
    await Bun.sleep(200);
    const recalled = String(await page.eval(commentText));
    const history = String(
      await page.eval(`localStorage.getItem(${js(COMPOSER_HISTORY_KEY)}) ?? ""`),
    );
    check(
      "Comments stay out of the thread prompt history",
      !recalled.includes("Draft for SH-1") && !history.includes("Draft for SH-1"),
      { recalled },
    );

    await page.eval(`sessionStorage.setItem(${js(FAIL_COMMENT_KEY)}, "1")`);
    await page.type("Unsent for SH-1");
    await page.press("Enter");
    const secondAgain = await page.pick("[data-issue-card]", { text: "Second in review" });
    if (secondAgain !== null) await page.click(secondAgain);
    await page.waitFor(`(${sheetText}).includes("Second in review")`, 5_000);
    await Bun.sleep(1_200);
    const leaked = String(await page.eval(commentText));
    check(
      "A comment that fails after switching stays out of the other issue's box",
      !leaked.includes("Unsent for SH-1"),
      { leaked },
    );
    await page.eval(`sessionStorage.removeItem(${js(FAIL_COMMENT_KEY)})`);
    const firstAgain = await page.pick("[data-issue-card]", { text: "First in review" });
    if (firstAgain !== null) await page.click(firstAgain);
    const restored = await waitTrue(
      page.waitFor(`(${commentText}).includes("Unsent for SH-1")`, 5_000),
    );
    check("The failed comment returns to its own issue's draft", restored);

    const edit = await page.pick(`${SHEET} [aria-label="Edit description"]`);
    if (edit !== null) await page.click(edit);
    await page.waitForSelector(`${SHEET} textarea[aria-label="Description"]`, 5_000);
    await page.focus(`${SHEET} textarea[aria-label="Description"]`);
    await page.type(" plus my edit");
    await h.apiOk("PATCH", issuePath, { description: "Agent rewrote it", actor: "agent" });
    const conflict = await succeeds(
      page.waitFor(
        `(${sheetText}).includes("changed the description while you were writing")`,
        6_000,
      ),
    );
    check("An agent's newer description shows a conflict instead of being overwritten", conflict);
    await ctx.shot("conflict");
    const keepMine = await page.pick(`${SHEET} button`, { text: "Save mine", exact: true });
    if (keepMine !== null) await page.click(keepMine);
    let savedDescription = "";
    for (let i = 0; i < 30 && !savedDescription.endsWith("plus my edit"); i += 1) {
      await Bun.sleep(200);
      const list = await h.apiOk("GET", `/api/agents/${harbor.agentId}/issues`);
      const issues = Array.isArray(list) ? list : asRecord(list, "issues").issues;
      const saved = (Array.isArray(issues) ? issues : []).map((i) => asRecord(i, "issue"));
      savedDescription = String(saved.find((i) => i.id === firstId)?.description ?? "");
    }
    check(
      "Save mine keeps the user's text after the conflict",
      savedDescription === "Original description plus my edit",
      savedDescription,
    );

    await page.focus(SHEET);
    await page.press("ArrowDown");
    const stepped = await succeeds(
      page.waitFor(`(${sheetText}).includes("2 of 2 in In review")`, 4_000),
    );
    check("ArrowDown steps to the next issue in the column", stepped);
    await page.press("Escape");
    await page.waitForGone(SHEET, 4_000).catch(() => undefined);
    const returned = await page.eval(
      `document.activeElement?.getAttribute("data-issue-card") !== null && document.activeElement?.textContent.includes("Second in review")`,
    );
    check("Escape closes the sheet and returns focus to the card", returned === true);

    const dupCard = await page.pick(`[data-issue-card=${js(getString(harborDup, "id", "issue"))}]`);
    if (dupCard !== null) await page.click(dupCard);
    const rightDup = await succeeds(
      page.waitFor(`(${sheetText}).includes("Harbor duplicate")`, 5_000),
    );
    check("A shared key opens the issue that was clicked", rightDup);

    await page.waitFor(issueSheetSettled, 3_000);
    const titleButton = await page.pick(`${SHEET} h2 button`);
    if (titleButton !== null) await page.click(titleButton);
    await page.waitForSelector(`${SHEET} textarea[aria-label="Title"]`, 3_000);
    await page.press("Escape");
    await Bun.sleep(200);
    const leftEditor = await page.eval(
      `${activeInSheet} && document.querySelector(${js(`${SHEET} textarea[aria-label="Title"]`)}) === null`,
    );
    check("Escape leaves the title editor and keeps focus in the sheet", leftEditor === true);
    await page.press("Escape");
    const closedByLadder = await waitTrue(page.waitForGone(SHEET, 4_000));
    check("A second Escape closes the sheet", closedByLadder);

    await page.goto(ctx.url("/issues?issue=SH-3"));
    await page.waitFor(`(${sheetText}).includes("Owned by Harbor")`, 10_000);
    await page.waitFor(issueSheetSettled, 3_000);
    const run = await page.pick(`${SHEET} button`, { text: "Run with Quill Sheet" });
    check("Run with agent targets the assignee", run !== null);
    if (run !== null) await page.click(run);
    const ran = await succeeds(
      page.waitFor(`location.pathname === ${js(`/bots/${quill.agentId}`)}`, 8_000),
    );
    check("Running another agent's assigned issue opens that agent", ran);

    await page.emulatePhone(390, 844);
    await page.goto(ctx.url("/issues?issue=SH-1"));
    await page.waitForSelector(SHEET, 10_000);
    await Bun.sleep(400);
    const narrow = await page.eval(`(() => {
      const sheet = document.querySelector(${js(SHEET)}).getBoundingClientRect();
      const close = document.querySelector(${js(`${SHEET} [aria-label="Close issue"]`)}).getBoundingClientRect();
      return { left: sheet.left, right: sheet.right, closeRight: close.right, width: innerWidth };
    })()`);
    const n = asRecord(narrow, "narrow");
    check(
      "At 390px the sheet fills the board and Close stays on screen",
      Number(n.closeRight) <= Number(n.width) && Number(n.right) - Number(n.left) >= 300,
      n,
    );
    await ctx.shot("narrow");
  },
};

export const ISSUE_SHEET_SCENARIOS: ReadonlyArray<Scenario> = [issueSheet];
