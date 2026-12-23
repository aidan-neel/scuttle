import { GPU_PROBE_STUB } from "./gpuProbeStub.ts";
import { COMPOSER, js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const PREFERENCES = "scuttle.preferences.v1";
const MODEL = '[data-composer-tray] button[aria-haspopup="dialog"]:not([aria-label])';
const SLIDER = '[role="slider"][aria-label="Reasoning effort"]';
const OPTION = '[role="option"]';
const SEARCH = 'input[role="combobox"][aria-label="Search models"]';

const MIXED_MODEL_COUNT = 16;

/**
 * The fake ACP agent advertises no reasoning efforts; give its models some, in this page only, and
 * follow them with enough models to scroll, every other one without efforts.
 */
const EFFORTFUL_FAKE_MODELS = `(() => {
  const real = window.fetch.bind(window);
  const mixed = Array.from({ length: ${MIXED_MODEL_COUNT} }, (_, index) => ({
    slug: "mixed-" + index,
    name: "Mixed " + index,
    efforts: index % 2 === 0 ? [] : ["low", "medium", "high"],
  }));
  const withEfforts = (provider) => ({
    ...provider,
    models: [
      ...provider.models.map((model) => ({
        ...model,
        efforts: model.slug === "fake-slow" ? ["medium", "high"] : ["low", "medium", "high"],
        defaultEffort: "high",
      })),
      ...mixed,
    ],
  });
  window.fetch = async (input, init) => {
    const response = await real(input, init);
    const url = String(input instanceof Request ? input.url : input);
    if (!url.endsWith("/api/workspace")) return response;
    const body = await response.clone().json();
    const providers = body.providers.map((p) => (p.id === "e2e-fake" ? withEfforts(p) : p));
    return new Response(JSON.stringify({ ...body, providers }), {
      status: response.status,
      headers: response.headers,
    });
  };
})()`;

const shownEffort = (ctx: ScenarioContext) =>
  ctx.page.eval(`document.querySelector(${js(SLIDER)})?.getAttribute("aria-valuetext") ?? null`);

const hoverRow = async (ctx: ScenarioContext, name: string) => {
  const row = await ctx.page.pick(`${OPTION} [data-model-name]`, { text: name, exact: true });
  if (row === null) throw new Error(`No "${name}" row in the model picker.`);
  await ctx.page.hover(row);
  await Bun.sleep(250);
  return row;
};

const openPicker = async (ctx: ScenarioContext) => {
  await ctx.page.click(MODEL);
  await ctx.page.waitForSelector(OPTION, 5_000);
  await Bun.sleep(350);
};

const homeIn = async (ctx: ScenarioContext, theme: string, width: number) => {
  const { page, fx } = ctx;
  await page.resize(width, 900);
  await page.goto(ctx.url("/"));
  await page.waitForSelector(COMPOSER, 20_000);
  await page.eval(`(() => {
    localStorage.clear();
    localStorage.setItem(${js(PREFERENCES)}, JSON.stringify({ theme: ${js(theme)} }));
    localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify({ ...fx.model, model: "fake-slow", effort: "medium" }))});
  })()`);
  await page.goto(ctx.url("/"));
  await page.waitForSelector('[aria-label^="Project:"]', 20_000);
  await page.click('[aria-label^="Project:"]');
  await page.waitForSelector('[role="menuitemradio"]', 5_000);
  const noProject = await page.pick('[role="menuitemradio"]', { text: "No project", exact: true });
  if (noProject !== null) {
    await page.click(noProject);
    await page.waitForGone('[role="menuitemradio"]', 5_000);
  }
  await page.waitForSelector(MODEL, 20_000);
  await Bun.sleep(600);
};

const effortSearchState = (ctx: ScenarioContext) =>
  ctx.page.eval(`({
    effort: document.querySelector(${js(SLIDER)})?.getAttribute("aria-valuetext") ?? null,
    searchFocused: document.activeElement === document.querySelector(${js(SEARCH)}),
  })`);

/** Drags the thumb from one end of the slider to the other, then steps back with the keyboard. */
const checkLiveEffort = async (ctx: ScenarioContext, where: string) => {
  const { page, check } = ctx;
  const slider = await page.rect(SLIDER);
  if (slider === null) throw new Error("The effort slider is missing.");
  const y = slider.y + slider.height / 2;
  await page.drag({ x: slider.x + 6, y }, { x: slider.x + slider.width - 6, y });
  const dragged = await effortSearchState(ctx);
  await page.press("ArrowLeft");
  const stepped = await effortSearchState(ctx);

  check(
    `${where}: dragging the slider and pressing Left change the effort live and keep the search focused`,
    js(dragged) === js({ effort: "High", searchFocused: true }) &&
      js(stepped) === js({ effort: "Medium", searchFocused: true }),
    { dragged, stepped },
  );
};

const checkEffort = async (ctx: ScenarioContext, theme: string, width: number) => {
  const { page, check } = ctx;
  const where = `${theme} ${width}px`;
  await homeIn(ctx, theme, width);
  await openPicker(ctx);
  await hoverRow(ctx, "Fake Fast");
  const hovered = await shownEffort(ctx);
  await ctx.shot(`picker-hover-${theme}-${width}`);

  await page.click(await hoverRow(ctx, "Fake Fast"));
  await page.waitForGone(OPTION, 5_000);
  const trigger = await page.text(MODEL);
  check(
    `${where}: hovering Fake Fast shows the Medium effort that clicking it carries over, not its High default`,
    hovered === "Medium" && trigger?.includes("Medium") === true,
    { hovered, trigger },
  );

  await openPicker(ctx);
  const reopened = await shownEffort(ctx);
  check(
    `${where}: reopened, the effort bar still shows the applied effort`,
    reopened === "Medium",
    reopened,
  );

  await checkLiveEffort(ctx, where);
  await page.press("Escape");
  await page.waitForGone(OPTION, 5_000);
};

const coveredActiveRow = (ctx: ScenarioContext) =>
  ctx.page.eval(`(() => {
    const row = document.querySelector('[role="option"][aria-selected="true"]');
    const list = row.closest('[role="listbox"]').parentElement.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    const visible = box.top >= list.top && box.bottom <= list.bottom;
    return visible ? null : row.querySelector("[data-model-name]").textContent;
  })()`);

/** The effort bar opens and closes as the highlight alternates, resizing the list under it. */
const checkKeyboardRowStaysVisible = async (ctx: ScenarioContext) => {
  await homeIn(ctx, "obsidian", 1440);
  await openPicker(ctx);

  const covered: unknown[] = [];
  for (let step = 0; step < MIXED_MODEL_COUNT; step++) {
    await ctx.page.press("ArrowDown");
    await Bun.sleep(350);
    const name = await coveredActiveRow(ctx);
    if (name !== null) covered.push(name);
  }

  ctx.check(
    "the effort bar never covers the row the arrow keys reach",
    covered.length === 0,
    covered,
  );
};

const modelPickerModes: Scenario = {
  id: 86,
  name: "Model picker: hover effort matching the clicked effort",
  run: async (ctx) => {
    await ctx.page.addInitScript(GPU_PROBE_STUB);
    await ctx.page.addInitScript(EFFORTFUL_FAKE_MODELS);
    for (const theme of ["obsidian", "daylight"]) {
      await checkEffort(ctx, theme, 1440);
      await checkEffort(ctx, theme, 390);
    }
    await checkKeyboardRowStaysVisible(ctx);
    await ctx.page.resize(1440, 900);
  },
};

export const MODEL_PICKER_MODE_SCENARIOS: ReadonlyArray<Scenario> = [modelPickerModes];
