import {
  createThread,
  getThreadDetail,
  threadStatus,
  waitForIdle,
  waitForRunning,
  waitForThread,
} from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  addChangedFiles,
  askQuestion,
  boxesOf,
  CARD,
  checkClean,
  checkCovers,
  CLOSE,
  COMMIT,
  door,
  MIN_PANEL_PX,
  near,
  PANEL,
  pickDoor,
  QUESTION,
  QUESTION_PROMPT,
  queueMessages,
  resizeArea,
  sameBox,
  settle,
  statusCount,
  STOP,
  tabStopsInThread,
  TOGGLE,
  typeDraft,
  workspaceHidden,
} from "./panelLayoutKit.ts";
import {
  checkTouchTarget,
  COMPOSER,
  hitBox,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
} from "./scenarioKit.ts";

const closed = (ctx: ScenarioContext) => ctx.page.waitForGone(PANEL, 4_000);

const isFocused = (selector: string) =>
  `document.activeElement !== null && document.activeElement === document.querySelector(${js(selector)})`;

const coverAll: Scenario = {
  id: 48,
  name: "On a short narrow thread an open panel covers everything and closes in one step",
  run: async (ctx) => {
    if (await workspaceHidden(ctx)) return;
    const { h, fx, page, check } = ctx;
    addChangedFiles(fx.repoDir, 30);
    const asking = await askQuestion(ctx, "Cover asks");
    const queued = await askQuestion(ctx, "Cover asks and queues");
    await queueMessages(ctx, queued, 3);

    for (const [label, id, sizes] of [
      [
        "question",
        asking,
        [
          [960, 640],
          [768, 600],
          [390, 667],
          [390, 560],
          [390, 420],
          [320, 420],
        ],
      ],
      [
        "question and 3 queued",
        queued,
        [
          [390, 844],
          [390, 667],
          [768, 600],
        ],
      ],
    ] as const) {
      await openThread(ctx, id);
      await page.waitForSelector(QUESTION, 10_000);
      for (const [width, height] of sizes) {
        const at = `${width}x${height} ${label}`;
        await page.resize(width, height);
        await Bun.sleep(400);
        await pickDoor(ctx, "Changes");
        await checkCovers(ctx, at);
        const panel = asRecord((await boxesOf(ctx)).panel, "panel");
        check(`${at}: at least ${MIN_PANEL_PX}px`, Number(panel.height) >= MIN_PANEL_PX, panel);
        await ctx.shot(`changes-${label.replaceAll(" ", "-")}-${width}x${height}`);
        await page.press("Escape");
        const escaped = await closed(ctx).then(
          () => true,
          () => false,
        );
        check(`${at}: one Escape closes the panel`, escaped);
        check(`${at}: Escape leaves the question alone`, await page.exists(QUESTION));
        if (!escaped) await page.click(TOGGLE);
        await Bun.sleep(300);
      }
    }

    await page.resize(390, 667);
    await openThread(ctx, asking);
    for (const name of ["Pull request", "Browser"]) {
      await pickDoor(ctx, name);
      await checkCovers(ctx, `390x667 ${name}`);
      await ctx.shot(`open-${name.toLowerCase().replace(" ", "-")}`);
      await page.click(TOGGLE);
      await closed(ctx);
    }
    await pickDoor(ctx, "Changes");
    check(
      "Opening a covering panel moves focus into it",
      (await page.eval(`document.querySelector(${js(PANEL)}).contains(document.activeElement)`)) ===
        true,
    );
    check("Tab never reaches a covered control", (await tabStopsInThread(ctx, 45)) === 0);
    await page.focus(PANEL);
    await page.press("2");
    check(
      "A number key does not answer the covered question",
      (await page.count(`${QUESTION} [aria-checked="true"]`)) === 0,
    );
    await page.emulatePhone(390, 667);
    await Bun.sleep(400);
    await checkTouchTarget(ctx, "Close is a 44px touch target", CLOSE);
    await checkTouchTarget(ctx, "The toggle is still a 44px touch target", TOGGLE);
    await page.click(TOGGLE);
    await closed(ctx);
    check(
      "The toggle closes the panel and keeps focus",
      (await page.eval(isFocused(TOGGLE))) === true,
    );
    await pickDoor(ctx, "Changes");
    await page.click(CLOSE);
    await closed(ctx);
    check("Close returns focus to the toggle", (await page.eval(isFocused(TOGGLE))) === true);
    const stop = asRecord(await page.eval(hitBox(STOP)), "stop");
    check("One tap on Close brings Stop back", Number(stop.height) >= 28, stop);
    await page.click(STOP);
    await waitForThread(h, asking, (detail) => threadStatus(detail) !== "needs-input");
    check("That Stop stops the run", threadStatus(await getThreadDetail(h, asking)) !== "running");

    const drafting = await createThread(h, fx, "Draft [slow:60]");
    await waitForRunning(h, drafting);
    await page.resize(390, 420);
    await openThread(ctx, drafting);
    await typeDraft(ctx, 12);
    await pickDoor(ctx, "Changes");
    await checkCovers(ctx, "390x420 12-line draft");
    await ctx.shot("draft-390x420");
    await page.click(CLOSE);
    await closed(ctx);
    check(
      "The draft survives the panel",
      (await page.eval(
        `document.querySelector(${js(COMPOSER)}).innerText.includes("Draft line 12")`,
      )) === true,
    );
    await page.click(COMPOSER);
    await h.apiOk("POST", "/api/design/files", { name: "From the agent", threadId: drafting });
    await page.waitForSelector(door("Design"), 8_000);
    await Bun.sleep(600);
    check(
      "A panel the agent opens does not cover someone typing a message",
      !(await page.exists(PANEL)) &&
        (await page.eval(
          `document.querySelector(${js(COMPOSER)}).contains(document.activeElement)`,
        )) === true,
    );
    await settle(ctx, drafting);
    await settle(ctx, queued);
  },
};

const CUE = `${PANEL} [data-panel-bar] button:not([aria-label="Close panel"])`;

const inputCue: Scenario = {
  id: 49,
  name: "A request behind a covering panel is announced once and one tap away",
  run: async (ctx) => {
    if (await workspaceHidden(ctx)) return;
    const { h, fx, page, check } = ctx;
    addChangedFiles(fx.repoDir, 30);
    const history = Array.from({ length: 60 }, (_, i) => `History ${i}`).join("\n");

    for (const [kind, target, ask, runtimeMode] of [
      ["question", QUESTION, QUESTION_PROMPT, "full-access"],
      ["permission", CARD, "Please [permission]", "approval-required"],
    ] as const) {
      const id = await createThread(h, fx, history, { runtimeMode });
      await waitForIdle(h, id);
      await page.resize(390, 667);
      await openThread(ctx, id);
      await pickDoor(ctx, "Changes");
      check(`${kind}: nothing asks before it arrives`, !(await page.exists(CUE)));
      const before = asRecord((await boxesOf(ctx)).panel, "panel");
      const samples = await page.sampleRect(`${PANEL} ${COMMIT}`, 2_000, async () => {
        await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: ask });
        await page.waitForSelector(target, 15_000);
      });
      check(
        `${kind}: the panel's content does not move when it arrives`,
        samples.maxY - samples.minY < 1 && samples.distinctHeights === 1,
        samples,
      );
      check(
        `${kind}: nor does its frame`,
        sameBox(before, asRecord((await boxesOf(ctx)).panel, "panel")),
      );
      check(`${kind}: the bar says Input needed`, (await page.text(CUE)) === "Input needed");
      check(`${kind}: announced once`, (await statusCount(ctx)) === 1);
      check(
        `${kind}: focus stays in the panel`,
        (await page.eval(
          `document.querySelector(${js(PANEL)}).contains(document.activeElement)`,
        )) === true,
      );
      check(`${kind}: Tab never reaches it`, (await tabStopsInThread(ctx, 45)) === 0);
      await ctx.shot(`${kind}-cue-390`);
      for (const [width, height] of [
        [390, 420],
        [320, 420],
      ] as const) {
        await page.emulatePhone(width, height);
        await Bun.sleep(400);
        await checkTouchTarget(ctx, `${kind}: the cue is 44px at ${width}x${height}`, CUE);
        await checkTouchTarget(ctx, `${kind}: so is Close`, CLOSE);
        await checkCovers(ctx, `${kind} cue ${width}x${height}`);
        await ctx.shot(`${kind}-cue-${width}x${height}`);
      }
      await page.emulatePhone(390, 667);
      await Bun.sleep(400);
      await page.press("Escape");
      await closed(ctx);
      check(`${kind}: Escape closes only the panel`, await page.exists(target));
      check(
        `${kind}: the run still waits`,
        threadStatus(await getThreadDetail(h, id)) === "needs-input",
      );
      await pickDoor(ctx, "Changes");
      check(`${kind}: not announced again`, (await statusCount(ctx)) === 1);
      await page.click(CUE);
      await closed(ctx);
      await Bun.sleep(500);
      const shown = asRecord(
        await page.eval(`(() => {
          const el = document.querySelector(${js(target)});
          const box = el.getBoundingClientRect();
          return { focused: el.contains(document.activeElement), top: box.top, bottom: box.bottom };
        })()`),
        "shown",
      );
      check(
        `${kind}: the cue closes the panel, shows and focuses it`,
        shown.focused === true && Number(shown.top) >= 44 && Number(shown.bottom) <= 667,
        shown,
      );
      await ctx.shot(`${kind}-revealed`);
      await settle(ctx, id);
    }
  },
};

const stackedLayout: Scenario = {
  id: 50,
  name: "A tall narrow thread stacks the panel, and crossing a threshold loses nothing",
  run: async (ctx) => {
    if (await workspaceHidden(ctx)) return;
    const { h, fx, page, check } = ctx;
    addChangedFiles(fx.repoDir, 60);
    const running = await createThread(h, fx, "Stacked [slow:90]");
    await waitForRunning(h, running);
    await openThread(ctx, running);

    const layoutAt = async (width: number, height: number) => {
      await resizeArea(ctx, width, height);
      const boxes = await boxesOf(ctx);
      const area = asRecord(boxes.area, "area");
      const panel = asRecord(boxes.panel, "panel");
      const thread = asRecord(boxes.thread, "thread");
      if (boxes.inert === true) return "cover";
      if (near(panel.height, Number(area.height) / 2) && near(panel.bottom, thread.top)) {
        return "stacked";
      }
      return near(panel.height, area.height) && near(panel.left, thread.right)
        ? "beside"
        : "unknown";
    };
    await pickDoor(ctx, "Changes");
    for (const [width, height, layout] of [
      [721, 600, "beside"],
      [719, 600, "cover"],
      [719, 959, "cover"],
      [719, 961, "stacked"],
      [390, 961, "stacked"],
      [390, 958, "cover"],
      [721, 961, "beside"],
    ] as const) {
      const got = await layoutAt(width, height);
      check(`Thread area ${width}x${height} is ${layout}`, got === layout, got);
      await checkClean(ctx, `${width}x${height}`);
    }

    await layoutAt(390, 961);
    await page.click(COMMIT);
    await page.type("fix: keep this message");
    const list = `${PANEL} :has(> *):is(.overflow-y-auto, [class*="overflow-y-auto"])`;
    await page.eval(`(() => {
      const el = [...document.querySelectorAll(${js(list)})].find((x) => x.scrollHeight > x.clientHeight + 40);
      el.setAttribute("data-e2e-scroll", ""); el.scrollTop = 30;
    })()`);
    const kept = async (label: string) => {
      const state = asRecord(
        await page.eval(
          `({ text: document.querySelector(${js(COMMIT)}).value, top: document.querySelector("[data-e2e-scroll]")?.scrollTop ?? null, focused: document.activeElement === document.querySelector(${js(COMMIT)}) })`,
        ),
        "kept",
      );
      check(
        `${label}: message, scroll and focus are kept`,
        state.text === "fix: keep this message" && state.top === 30 && state.focused === true,
        state,
      );
    };
    await resizeArea(ctx, 390, 620);
    const keyboard = await boxesOf(ctx);
    check("A keyboard-sized shrink while typing keeps it stacked", keyboard.inert === false);
    check(
      "The panel keeps 280px there",
      Number(asRecord(keyboard.panel, "panel").height) >= MIN_PANEL_PX,
      keyboard.panel,
    );
    await kept("Shrink while typing");
    await page.press("Tab");
    await Bun.sleep(400);
    check("Leaving the field then covers", (await boxesOf(ctx)).inert === true);
    await page.focus(COMMIT);
    for (const [width, height] of [
      [390, 620],
      [760, 620],
      [390, 961],
    ] as const) {
      await page.eval("document.activeElement.blur()");
      await resizeArea(ctx, width, height);
      await page.focus(COMMIT);
      await kept(`${width}x${height}`);
    }

    await layoutAt(390, 960);
    const before = asRecord((await boxesOf(ctx)).panel, "panel");
    await typeDraft(ctx, 12);
    check(
      "A growing draft does not move the panel",
      sameBox(before, asRecord((await boxesOf(ctx)).panel, "panel")),
    );
    const checkDock = async (label: string) => {
      const fit = asRecord(
        await page.eval(`(() => {
          const area = document.querySelector("[data-side-pane]").parentElement.getBoundingClientRect();
          const view = document.querySelector(".scroll-fade-y:has(article[data-turn-id])").getBoundingClientRect();
          const dock = document.querySelector(".composer-dock")?.getBoundingClientRect();
          return { bottom: area.bottom, dockBottom: dock?.bottom, dockTop: dock?.top, viewBottom: view.bottom, conversation: view.height };
        })()`),
        "fit",
      );
      check(
        `${label}: the composer area stays in its half, under the conversation`,
        Number(fit.dockBottom) <= Number(fit.bottom) + 1 &&
          Number(fit.dockTop) >= Number(fit.viewBottom) - 1 &&
          Number(fit.conversation) >= 90,
        fit,
      );
      for (const [name, selector] of [
        ["Stop", STOP],
        ["Send", '[aria-label="Send message"]'],
      ] as const) {
        if (!(await page.exists(selector)) && name === "Send") continue;
        const box = asRecord(await page.eval(hitBox(selector)), name);
        check(`${label}: ${name} is clickable`, Number(box.height) >= 28, box);
      }
      await checkClean(ctx, label);
    };
    await checkDock("Stacked, 12-line draft");
    await ctx.shot("draft");
    await page.click(STOP);
    await waitForIdle(h, running);

    const asking = await askQuestion(ctx, "Stacked asks");
    await queueMessages(ctx, asking, 3);
    await openThread(ctx, asking);
    await pickDoor(ctx, "Changes");
    await layoutAt(390, 960);
    await checkDock("Stacked, question and 3 queued");
    const submit = asRecord(
      await page.eval(`(() => {
        const section = document.querySelector(${js(QUESTION)});
        section.scrollTop = 9999;
        const button = [...section.querySelectorAll("button")].at(-1);
        const box = button.getBoundingClientRect();
        const view = section.getBoundingClientRect();
        return { label: button.textContent, shown: box.bottom <= view.bottom + 1 && box.top >= view.top };
      })()`),
      "submit",
    );
    check("The question scrolls to its Submit button", submit.shown === true, submit);
    await ctx.shot("question-queue");
    await settle(ctx, asking);

    const guarded = await createThread(
      h,
      fx,
      Array.from({ length: 40 }, (_, i) => `History ${i}`).join("\n"),
      { runtimeMode: "approval-required" },
    );
    await waitForIdle(h, guarded);
    await openThread(ctx, guarded);
    await pickDoor(ctx, "Changes");
    await layoutAt(390, 960);
    const still = asRecord((await boxesOf(ctx)).panel, "panel");
    await h.apiOk("POST", `/api/threads/${guarded}/turns`, { prompt: "Go [permission]" });
    await page.waitForSelector(CARD, 15_000);
    await Bun.sleep(1_200);
    check(
      "A permission does not move the stacked panel",
      sameBox(still, asRecord((await boxesOf(ctx)).panel, "panel")),
    );
    const card = asRecord(
      await page.eval(`(() => {
        const button = [...document.querySelectorAll(${js(`${CARD} button`)})].find((b) => b.textContent.includes("Allow once"));
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { clickable: button.contains(hit), top: box.top };
      })()`),
      "card",
    );
    check("Its buttons are on screen and clickable", card.clickable === true, card);
    await settle(ctx, guarded);
    await waitForIdle(h, guarded);

    await h.apiOk("POST", `/api/threads/${guarded}/turns`, { prompt: "Go [slow:4] [permission]" });
    await waitForRunning(h, guarded);
    await queueMessages(ctx, guarded, 3);
    await page.waitForSelector(`article:last-of-type ${CARD} button`, 15_000);
    await Bun.sleep(1_200);
    await checkDock("Stacked, 3 queued and then a permission");
    const asked = await page.eval(`(() => {
      const reachable = (el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      };
      return [...document.querySelectorAll("button")].filter((b) => ["Allow once", "Input needed"].includes(b.textContent.trim()) && reachable(b)).map((b) => b.textContent.trim());
    })()`);
    check(
      "The new permission or its pill is on screen and clickable",
      Array.isArray(asked) && asked.length > 0,
      asked,
    );
    await ctx.shot("permission");
    await settle(ctx, guarded);
  },
};

export const PANEL_LAYOUT_SCENARIOS: ReadonlyArray<Scenario> = [coverAll, inputCue, stackedLayout];
