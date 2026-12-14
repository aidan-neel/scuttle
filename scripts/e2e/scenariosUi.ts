import {
  createThread,
  getThreadDetail,
  threadOf,
  waitForIdle,
  waitForRunning,
} from "./fixtures.ts";
import { asRecord, getNumber, getRecord, records } from "./json.ts";
import { TOGGLE, workspaceHidden } from "./panelLayoutKit.ts";
import {
  bodyIncludes,
  clickSidebarThread,
  COMPOSER,
  composerText,
  js,
  openThread,
  openThreadsAsTabs,
  repoFileExists,
  repoGrep,
  type Scenario,
  succeeds,
  TAB,
  tabCount,
  TABLIST,
  typeInComposer,
  within,
} from "./scenarioKit.ts";

const composerHistoryAndDrafts: Scenario = {
  id: 1,
  name: "Composer history and per-thread drafts",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const t1 = await createThread(h, fx, "Draft thread one");
    const t2 = await createThread(h, fx, "Draft thread two");
    await Promise.all([waitForIdle(h, t1), waitForIdle(h, t2)]);
    await openThread(ctx, t1);
    await typeInComposer(page, "history-entry-one");
    await page.press("Enter");
    await bodyIncludes(page, "history-entry-one");
    await waitForIdle(h, t1);
    await page.waitFor(`(document.querySelector(${js(COMPOSER)})?.innerText ?? "").trim() === ""`);
    await page.click(COMPOSER);
    await page.press("ArrowUp");
    await Bun.sleep(150);
    const recalled = await composerText(page);
    check("ArrowUp recalls last sent prompt", recalled === "history-entry-one", recalled);
    await page.press("ArrowDown");
    await Bun.sleep(150);
    const restored = await composerText(page);
    check("ArrowDown returns to empty draft", restored === "", restored);

    await page.type("draft-only-t1");
    await Bun.sleep(600);
    const stored = await page.eval(
      `Object.keys(localStorage).some((k) => (localStorage.getItem(k) ?? "").includes("draft-only-t1"))`,
    );
    check("Draft persisted to localStorage", stored === true);
    await clickSidebarThread(page, t2);
    const otherDraft = await composerText(page);
    check("Other thread composer does not inherit draft", otherDraft === "", otherDraft);
    await clickSidebarThread(page, t1);
    const back = await composerText(page);
    check("Draft restored after route switch", back === "draft-only-t1", back);
    await page.goto(ctx.url(`/threads/${t1}`));
    await page.waitForSelector(COMPOSER, 20_000);
    await Bun.sleep(500);
    const reloaded = await composerText(page);
    check("Draft restored after full reload", reloaded === "draft-only-t1", reloaded);
    await ctx.shot("draft-restored");
  },
};

const tabsCloseAffordances: Scenario = {
  id: 2,
  name: "Tab context-menu close, middle-click close, no X buttons or spinners",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const ids = await Promise.all(
      ["Tab alpha", "Tab bravo", "Tab charlie"].map((p) => createThread(h, fx, p)),
    );
    await Promise.all(ids.map((id) => waitForIdle(h, id)));
    await openThreadsAsTabs(ctx, ids);
    const opened = await tabCount(ctx);
    check("Visiting three threads opens three tabs", opened >= 3, { opened });
    const closeButtons = await page.eval(`(() => {
      const list = document.querySelector(${js(TABLIST)});
      if (!list) return -1;
      const nested = list.querySelectorAll('[role="tab"] button, [role="tab"] [role="button"]').length;
      const labelled = [...list.querySelectorAll("[aria-label]")].filter((el) => /close/i.test(el.getAttribute("aria-label") ?? "")).length;
      return nested + labelled;
    })()`);
    check("Zero X/close buttons inside tabs", closeButtons === 0, { closeButtons });

    const busyId = ids[1];
    if (busyId !== undefined) {
      await h.apiOk("POST", `/api/threads/${busyId}/turns`, { prompt: "keep working [slow:6]" });
      await waitForRunning(h, busyId);
      await Bun.sleep(700);
      const spinners = await page.eval(`(() => {
        const header = document.querySelector(${js(TABLIST)})?.closest("header");
        if (!header) return -1;
        const cues = new Set(["Input needed", "Error", "Needs attention"]);
        const imgs = [...header.querySelectorAll('[role="img"][aria-label]')].filter((el) => !cues.has(el.getAttribute("aria-label")));
        return imgs.length + header.querySelectorAll(".animate-spin").length;
      })()`);
      check("Zero working spinners in top bar while a thread runs", spinners === 0, { spinners });
      await ctx.shot("running-tabs");
      await h.api("POST", `/api/threads/${busyId}/interrupt`);
    }

    const beforeMenu = await tabCount(ctx);
    const lastTab = await page.pick(TAB, { nth: beforeMenu - 1 });
    if (lastTab === null) throw new Error("No tab to right-click");
    await page.click(lastTab, "right");
    const menuItem = await succeeds(
      page.waitFor(
        `[...document.querySelectorAll('[role="menuitem"]')].some((el) => el.textContent.trim() === "Close tab")`,
        3_000,
      ),
    );
    check("Right-click opens tab context menu with Close tab", menuItem);
    if (menuItem) {
      await ctx.shot("context-menu");
      const item = await page.pick('[role="menuitem"]', { text: "Close tab", exact: true });
      if (item !== null) await page.click(item);
      await Bun.sleep(400);
      const afterMenu = await tabCount(ctx);
      check("Context menu Close tab removes the tab", afterMenu === beforeMenu - 1, {
        beforeMenu,
        afterMenu,
      });
    }
    const beforeMiddle = await tabCount(ctx);
    const middleTab = await page.pick(TAB, { nth: beforeMiddle - 1 });
    if (middleTab !== null) {
      await page.click(middleTab, "middle");
      await Bun.sleep(400);
      const afterMiddle = await tabCount(ctx);
      check("Middle-click closes a tab", afterMiddle === beforeMiddle - 1, {
        beforeMiddle,
        afterMiddle,
      });
    }
  },
};

const scrollRulerGone: Scenario = {
  id: 3,
  name: "ScrollRuler removed",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const id = await createThread(h, fx, "Ruler check one");
    await waitForIdle(h, id);
    for (const prompt of ["Ruler two", "Ruler three", "Ruler four"]) {
      await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt });
      await waitForIdle(h, id);
    }
    await openThread(ctx, id);
    const outline = await page.count(
      'nav[aria-label="Conversation outline"], [aria-label^="Jump to message"]',
    );
    check("No conversation outline / ruler in DOM", outline === 0, { outline });
    check(
      "ScrollRuler.tsx deleted",
      !repoFileExists("apps/web/src/components/thread/ScrollRuler.tsx"),
    );
    const refs = repoGrep("ScrollRuler", "apps/web/src");
    check("No ScrollRuler references in apps/web/src", refs.length === 0, refs);
  },
};

const headerAlignment: Scenario = {
  id: 4,
  name: "Right sidebar toggle position and header badge alignment",
  run: async (ctx) => {
    if (await workspaceHidden(ctx)) return;
    const { h, fx, page, check } = ctx;
    const id = await createThread(h, fx, "Header alignment");
    await waitForIdle(h, id);
    await openThread(ctx, id);
    const toggleSel = TOGGLE;
    await page.waitForSelector(toggleSel, 10_000);
    const layout = await page.eval(`(() => {
      const toggle = document.querySelector(${js(toggleSel)});
      const header = toggle.closest("header");
      const list = header.querySelector(${js(TABLIST)});
      const listRight = list ? list.getBoundingClientRect().right : 0;
      const t = toggle.getBoundingClientRect();
      const items = [...header.querySelectorAll("button, a, [role='button'], [data-slot='badge']")]
        .filter((el) => el !== toggle && !el.closest(${js(TABLIST)}))
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && r.left >= listRight)
        .map(({ el, r }) => ({ label: el.getAttribute("aria-label") ?? el.textContent.trim().slice(0, 24), right: r.right, height: r.height, cy: r.top + r.height / 2 }));
      return { toggle: { right: t.right, height: t.height, cy: t.top + t.height / 2, x: t.x }, items };
    })()`);
    const measured = asRecord(layout, "headerLayout");
    const toggleBox = getRecord(measured, "toggle", "headerLayout");
    const items = records(measured.items, "headerLayout.items");
    const toggleRecord = {
      right: getNumber(toggleBox, "right"),
      height: getNumber(toggleBox, "height"),
      cy: getNumber(toggleBox, "cy"),
    };
    check("Side panel toggle is 28px tall", within(toggleRecord.height, 28, 0.5), toggleRecord);
    const doors = items.map((item) => String(item.label));
    check(
      "Header doors read Changes, Pull request, Browser, in that order",
      doors.length === 3 &&
        doors[0]?.startsWith("Changes") === true &&
        doors[1] === "Pull request" &&
        doors[2] === "Browser",
      doors,
    );
    const maxOtherRight = Math.max(0, ...items.map((item) => getNumber(item, "right")));
    check(
      "Side panel toggle is the rightmost header control",
      toggleRecord.right >= maxOtherRight - 0.5,
      { toggle: toggleRecord.right, maxOtherRight },
    );
    for (const item of items) {
      const height = getNumber(item, "height");
      const cy = getNumber(item, "cy");
      check(
        `Header item "${String(item.label)}" height matches toggle (±1px) and is vertically centered`,
        Math.abs(height - toggleRecord.height) <= 1 && within(cy, toggleRecord.cy, 1),
        { height, toggleHeight: toggleRecord.height, cy, toggleCy: toggleRecord.cy },
      );
    }
    const before = await page.rect(toggleSel);
    await page.click(toggleSel);
    await Bun.sleep(600);
    const after = await page.rect(toggleSel);
    check(
      "Toggle stays in place when side panel opens",
      before !== null &&
        after !== null &&
        within(before.x, after.x, 1) &&
        within(before.y, after.y, 1),
      { before, after },
    );
    await ctx.shot("side-panel-open");
  },
};

const tabStability: Scenario = {
  id: 5,
  name: "No tab-bar vertical jump on scroll/height change; Viz MorphHeight",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of a tall message`).join("\n");
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1)
      ids.push(await createThread(h, fx, `Stability ${i} ${i === 0 ? long : ""}`));
    await Promise.all(ids.map((id) => waitForIdle(h, id)));
    const main = ids[0];
    if (main === undefined) return;
    for (let i = 0; i < 3; i += 1) {
      await h.apiOk("POST", `/api/threads/${main}/turns`, { prompt: long });
      await waitForIdle(h, main);
    }
    await page.resize(900, 800);
    await openThreadsAsTabs(ctx, [...ids.slice(1), main]);
    await page.eval("window.__e2eLayoutShift = 0");
    const scroller = await page.pick("main .overflow-y-auto, .overflow-y-auto");
    const samples = await page.sampleRect(TABLIST, 1600, async () => {
      if (scroller !== null) {
        await page.scrollBy(scroller, -1200);
        await Bun.sleep(300);
        await page.scrollBy(scroller, 1200);
      }
      await page.click(COMPOSER);
      for (let i = 0; i < 5; i += 1) {
        await page.type(`grow ${i}`);
        await page.press("Enter", ["Shift"]);
      }
    });
    check(
      "Tab bar does not move vertically during scroll/composer growth",
      samples.maxY - samples.minY <= 0.5,
      samples,
    );
    check("Tab bar height stays constant", samples.maxHeight - samples.minHeight <= 0.5, samples);
    await page.eval(
      `(() => { const l = document.querySelector(${js(TABLIST)}); if (l) l.scrollLeft = l.scrollWidth; })()`,
    );
    await Bun.sleep(300);
    const tabYs = (await page.rects(TAB)).map((r) => Math.round(r.y * 10) / 10);
    check("All tabs share one baseline after horizontal scroll", new Set(tabYs).size <= 1, tabYs);
    const active = await page.sampleRect(`${TAB}[aria-selected="true"]`, 600, async () => {
      const first = await page.pick(TAB, { nth: 0 });
      if (first !== null) await page.click(first);
    });
    check(
      "Active tab does not jump vertically",
      active.samples === 0 || active.maxY - active.minY <= 0.5,
      active,
    );
    const shift = await page.layoutShiftScore();
    check("Layout shift during scroll/typing/tab switch stays below 0.05", shift < 0.05, { shift });
    check(
      "Viz cards wrap content in MorphHeight (static)",
      repoGrep("<MorphHeight", "apps/web/src/components/viz").length > 0,
    );
    await ctx.shot("tabs-overflow");
  },
};

const checkmarkConfirmations: Scenario = {
  id: 6,
  name: "Compact-At save and Create a Scuttlehead checkmark confirmations",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const id = await createThread(h, fx, "Context budget check");
    await waitForIdle(h, id);
    await openThread(ctx, id);
    const trigger = '[aria-label^="Context window:"]';
    const hasTrigger = await succeeds(page.waitForSelector(trigger, 8_000));
    check("Context window ring visible after a turn with usage", hasTrigger);
    if (hasTrigger) {
      await page.hover(trigger);
      await page.waitForSelector('[role="dialog"] button[aria-label^="Compact at"]', 5_000);
      await page.domClick('[role="dialog"] button[aria-label^="Compact at"]');
      await page.waitForSelector('[role="dialog"] input', 5_000);
      await page.focus('[role="dialog"] input');
      await page.press("a", ["Control"]);
      await page.type("150000");
      const save = await page.pick('[role="dialog"] button', { text: "Save", exact: true });
      if (save === null) throw new Error("Compact-at Save button not found");
      await page.click(save);
      const mark = await succeeds(
        page.waitFor(
          `document.querySelector('[role="dialog"] .animate-check-pop, [role="dialog"] [class*="check-pop"]') !== null || [...document.querySelectorAll(${js(`${trigger} svg`)})].some((el) => el.getAttribute("class")?.includes("opacity-100"))`,
          1_500,
          20,
        ),
      );
      check("Compact-At save shows a checkmark confirmation", mark);
      await ctx.shot("compact-saved");
      await Bun.sleep(1_200);
      const thread = threadOf(await getThreadDetail(h, id));
      check("Compact-At value persisted to thread", thread.compactAtTokens === 150_000, {
        compactAtTokens: thread.compactAtTokens,
      });
    }
    await page.press("Escape");
    const million = await createThread(h, fx, "Million-token window", {
      modelSelection: { ...fx.model, model: "fake-fast-1m" },
    });
    await waitForIdle(h, million);
    await openThread(ctx, million);
    await page.hover(trigger);
    const compactAt = '[role="dialog"] button[aria-label^="Compact at"]';
    await page.waitForSelector(compactAt, 5_000);
    const label = await page.eval(
      `document.querySelector(${js(compactAt)}).getAttribute("aria-label")`,
    );
    check("A 1M window compacts at the 400K default", label === "Compact at 400K of 1M", label);
    await page.moveAway();
    await page.waitForGone(compactAt, 5_000);
    await page.click('[aria-label="New Scuttlehead"]');
    await page.waitForSelector('[aria-label="Scuttlehead name"]', 5_000);
    await page.focus('[aria-label="Scuttlehead name"]');
    await page.type("Checkmark Agent");
    const create = await page.pick('[role="dialog"] button', { text: "Create a Scuttlehead" });
    if (create === null) throw new Error("Create a Scuttlehead button not found");
    await page.click(create);
    const created = await succeeds(
      page.waitFor(
        `[...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent.includes("Created") && b.querySelector('[class*="check-pop"]'))`,
        3_000,
        20,
      ),
    );
    check("Create a Scuttlehead button flips to checkmark + Created", created);
    await ctx.shot("agent-created");
    const agents = records(await h.apiOk("GET", "/api/agents"), "agents");
    check(
      "Agent exists after creation",
      agents.some((a) => a.name === "Checkmark Agent"),
    );
  },
};

const voicePill: Scenario = {
  id: 7,
  name: "Voice pill inline placement, no composer height shift, setup dialog morph",
  run: async (ctx) => {
    const { h, fx, page, check, note } = ctx;
    const id = await createThread(h, fx, "Voice check");
    await waitForIdle(h, id);
    await openThread(ctx, id);
    const mic = '[aria-label="Dictate"]';
    const hasMic = await succeeds(page.waitForSelector(mic, 5_000));
    check("Dictate button rendered in composer toolbar", hasMic);
    if (!hasMic) return;
    const composerBox = await page.eval(
      `document.querySelector(${js(COMPOSER)})?.closest("form, [class*='rounded']")?.getBoundingClientRect().height ?? 0`,
    );
    const [samples, morph] = await Promise.all([
      page.sampleRect(COMPOSER, 1_500, async () => {
        await page.click(mic);
      }),
      page.sampleRect('[role="dialog"]', 1_500),
    ]);
    check(
      "Composer input does not shift vertically when voice starts",
      samples.maxY - samples.minY <= 1,
      samples,
    );
    const afterBox = await page.eval(
      `document.querySelector(${js(COMPOSER)})?.closest("form, [class*='rounded']")?.getBoundingClientRect().height ?? 0`,
    );
    check(
      "Composer container height unchanged",
      typeof composerBox === "number" &&
        typeof afterBox === "number" &&
        within(composerBox, afterBox, 1),
      { composerBox, afterBox },
    );
    const dialog = await page.exists('[role="dialog"]');
    const pill = await page.pick(
      '[aria-label="Cancel dictation"], [aria-label="Finish dictation"], [aria-label="Dismiss"]',
    );
    if (pill !== null && !dialog) {
      const pillRect = await page.rect(pill);
      const micRect = await page.rect(mic);
      check(
        "Voice pill sits inline on the composer toolbar row",
        pillRect !== null &&
          micRect !== null &&
          within(pillRect.y + pillRect.height / 2, micRect.y + micRect.height / 2, 6),
        { pillRect, micRect },
      );
    }
    if (dialog) {
      if (morph.distinctHeights > 1) {
        check(
          "VoiceQuickSetupDialog height morphs without single-frame jumps (≤40px/frame)",
          morph.maxStepHeight <= 40,
          morph,
        );
      } else {
        note(`Setup dialog opened at one height (${morph.maxHeight}px); morph not exercised`);
      }
      await ctx.shot("voice-setup");
    } else {
      note("VoiceQuickSetupDialog did not open (speech model may already be set up)");
    }
    await ctx.shot("voice");
    await page.press("Escape");
  },
};

export const UI_SCENARIOS: ReadonlyArray<Scenario> = [
  composerHistoryAndDrafts,
  tabsCloseAffordances,
  scrollRulerGone,
  headerAlignment,
  tabStability,
  checkmarkConfirmations,
  voicePill,
];
