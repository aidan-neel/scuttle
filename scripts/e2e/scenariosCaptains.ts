import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createThread, waitForIdle } from "./fixtures.ts";
import { asRecord, getString, records } from "./json.ts";
import { js, openThread, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const promote = async (ctx: ScenarioContext, name: string) => {
  const { h, fx, page, check } = ctx;
  const id = await createThread(h, fx, name);
  await waitForIdle(h, id);
  const base = `/api/threads/${id}`;
  await h.apiOk("POST", base + "/promote-captain", { name });
  await openThread(ctx, id);
  const row = `section[aria-label="Captains"] a[data-sidebar-target="captain:${id}"]`;
  await page.waitForSelector(row + " .bot-identicon", 10000);
  check(
    "The promoted Captain has a named row and identicon",
    ((await page.text(row)) ?? "").includes(name),
  );
  return { id, base, row };
};

const clickText = async ({ page }: ScenarioContext, selector: string, label: string) => {
  await page.waitFor(
    `[...document.querySelectorAll(${js(selector)})].some(el=>el.textContent.trim()===${js(label)})`,
    8000,
  );
  const item = await page.pick(selector, { text: label, exact: true });
  if (!item) throw new Error(`Missing ${label}`);
  await page.click(item);
};

const settings: Scenario = {
  id: 111,
  name: "Captain settings and Drive revision history",
  run: async (ctx) => {
    const { page, check, h } = ctx;
    const { row, id } = await promote(ctx, "Compass");
    await page.click(row, "right");
    await clickText(ctx, '[role="menuitem"]', "Captain settings");
    const dialog = '[role="dialog"]';
    const tab = `${dialog} nav[aria-label="Settings"] button`;
    for (const pane of ["Models", "Automations", "Skills", "Issues", "General"]) {
      await clickText(ctx, tab, pane);
      await page.waitForSelector(`${dialog} section[aria-label=${js(pane)}]`, 5000);
      check(`${pane} is active`, (await page.text(tab + '[aria-current="page"]')) === pane);
    }

    const captain = async () => {
      const thread = asRecord(await h.apiOk("GET", `/api/threads/${id}`), "thread");
      return asRecord(asRecord(thread.thread ?? thread, "thread").captain, "captain");
    };
    const budget = `${dialog} input[aria-label="Budget in US dollars"]`;
    await page.click(budget);
    await page.type("12.5");
    check(
      "An edit waits for Save",
      asRecord((await captain()).limits, "limits").maxBudgetUsd === null,
    );
    await clickText(ctx, dialog + " footer button", "Save");
    await page.waitForGone(dialog, 8000);
    check(
      "Save stores the budget",
      asRecord((await captain()).limits, "limits").maxBudgetUsd === 12.5,
    );

    await page.click(row, "right");
    await clickText(ctx, '[role="menuitem"]', "Captain settings");
    await clickText(ctx, tab, "Drive");
    const file = '[title="CREW.md"]';
    await page.waitForSelector(file, 8000);
    await page.click(file);
    const editor = 'section[aria-label="CREW.md"]';
    const drive = `/api/drive/captain/${id}`;
    const read = async () => asRecord(await h.apiOk("GET", drive + "/file?path=CREW.md"), "file");
    const original = await read();
    const draft = "Keep changes small and run the tests.";
    await clickText(ctx, editor + " button", "Edit");
    const field = 'textarea[aria-label="Edit CREW.md"]';
    await page.focus(field);
    await page.selectAll();
    await page.type(draft);
    await clickText(ctx, editor + " button", "Save");
    await page.waitForGone(field, 8000);
    const saved = await read();
    check(
      "Save writes a new revision",
      saved.content === draft &&
        typeof saved.revisionId === "string" &&
        saved.revisionId !== original.revisionId,
      saved,
    );
    const history = 'aside[aria-label="History"]';
    const entries = history + " button[aria-pressed]";
    await page.waitFor(`document.querySelectorAll('${entries}').length>=2`, 8000);
    await page.click(dialog + ' button[aria-label="History"]');
    await page.click(history + " > div:nth-of-type(2) button[aria-pressed]");
    await clickText(ctx, history + " button", "Restore");
    await page.waitFor(`document.querySelectorAll('${entries}').length>=3`, 8000);
    const restored = await read();
    check(
      "Restore commits the previous CREW.md",
      restored.content === original.content &&
        typeof restored.revisionId === "string" &&
        restored.revisionId !== saved.revisionId &&
        restored.revisionId !== original.revisionId,
      restored,
    );
  },
};
const decision: Scenario = {
  id: 112,
  name: "Captain decisions appear inline and resolve through Needs you",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const { base } = await promote(ctx, "Lookout");
    const title = "Which fixture should we use?";
    const ask = asRecord(
      await h.apiOk("POST", base + "/asks", {
        kind: "decision",
        title,
        summaryBullets: [],
        allowFreeText: false,
        options: [
          { id: "small", label: "Small fixture" },
          { id: "large", label: "Large fixture" },
        ],
      }),
      "ask",
    );
    const pill = `[...document.querySelectorAll("li button")].find(el=>el.textContent.trim()===${js(title)})`;
    await page.waitFor(`${pill}!==undefined`, 8000);
    await clickText(ctx, "li button", title);
    const dock = "[data-dock-frame]";
    const option = dock + ' [role="radio"]';
    await page.waitForSelector(option, 5000);
    check(
      "Needs you presents both choices",
      ((await page.text(dock)) ?? "").includes(title) && (await page.count(option)) === 2,
    );
    await page.click(option);
    await clickText(ctx, dock + " button", "Send answer");
    await page.waitForGone(option, 5000);
    await page.waitFor(`${pill}===undefined`, 5000);
    const answer = records(await h.apiOk("GET", base + "/asks"), "asks").find(
      (item) => item.id === ask.id,
    );
    check(
      "Only the selected answer was saved",
      answer?.status === "answered" && answer.selectedOptionId === "small",
      answer,
    );
    check(
      "The decision leaves Needs you",
      !records(await h.apiOk("GET", "/api/needs-you/asks"), "pending").some(
        (item) => item.id === ask.id,
      ),
    );
  },
};
const work: Scenario = {
  id: 113,
  name: "Captain hub tracks goals and gates swarm crew on budget approval",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const fixture = NodePath.join(ctx.fx.repoDir, "captain-latency.txt");
    NodeFS.writeFileSync(fixture, "Latency sample\n", { flag: "wx" });
    try {
      const { base, id } = await promote(ctx, "Navigator");
      const title = "Reduce fixture latency";
      const goal = asRecord(
        await h.apiOk("POST", base + "/goals", {
          key: "latency",
          title,
          kind: "metric",
          direction: "lower",
          targetValue: 10,
        }),
        "goal",
      );
      await page.click('[aria-label="Open panel"]');
      for (const section of ["Goals", "Services", "Diffs"]) {
        const add = 'button[aria-label="New tab"]';
        await page.waitForSelector(add, 5000);
        await page.click(add);
        const button = `section[aria-label="${section}"] h3 button`;
        await page.waitForSelector(button, 8000);
        await page.click(button);
        const tab = section === "Diffs" ? "Diff" : section;
        await page.waitFor(
          `[...document.querySelectorAll('[role="tab"][aria-selected="true"]')].some(el=>el.textContent.includes(${js(tab)}))`,
          5000,
        );
        if (section === "Goals")
          await page.waitFor(
            `document.querySelector('[role="tabpanel"]')?.innerText.includes("latency")`,
            5000,
          );
        check(`${tab} opens`, await page.exists('[role="tabpanel"]'));
      }
      const proposal = asRecord(
        await h.apiOk("POST", base + "/swarms", {
          title: "Measure latency",
          brief: "Measure the fixture",
          pattern: "build",
          plannedWorkers: 2,
          maxBudgetUsd: 10,
          maxTurnsPerWorker: 2,
          models: [],
          goalId: getString(goal, "id"),
        }),
        "proposal",
      );
      const card = '[aria-label="Measure latency"]';
      await page.waitForSelector(card, 8000);
      const crew = async () => records(await h.apiOk("GET", base + "/crew"), "crew");
      check(
        "The proposal creates no crew before approval",
        proposal.status === "proposed" && (await crew()).length === 0,
      );
      await clickText(ctx, card + " button", "Approve & launch");
      await page.waitForSelector(card + ' [role="status"]', 8000);
      const swarm = records(await h.apiOk("GET", base + "/swarms"), "swarms").find(
        (item) => item.id === proposal.id,
      );
      const members = await crew();
      const launched = swarm?.crewThreadIds;
      check(
        "The swarm lists both crew threads",
        Array.isArray(launched) &&
          launched.length === 2 &&
          members.every((member) => launched.includes(member.id)),
        launched,
      );
      check(
        "Approval launches exactly the proposed crew",
        swarm?.status === "running" &&
          members.length === 2 &&
          members.every((member) => member.captainThreadId === id),
        swarm,
      );
    } finally {
      NodeFS.unlinkSync(fixture);
    }
  },
};
export const CAPTAIN_SCENARIOS: ReadonlyArray<Scenario> = [settings, decision, work];
