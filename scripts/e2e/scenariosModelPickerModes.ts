import { GPU_PROBE_STUB } from "./gpuProbeStub.ts";
import { COMPOSER, js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const PREFERENCES = "scuttle.preferences.v1";
const MODEL = 'form button[aria-haspopup="dialog"]:not([aria-label])';
const SLIDER = '[role="slider"][aria-label="Reasoning effort"]';
const OPTION = '[role="option"]';

/** The fake ACP agent advertises no reasoning efforts; give its models some, in this page only. */
const EFFORTFUL_FAKE_MODELS = `(() => {
  const real = window.fetch.bind(window);
  const withEfforts = (provider) => ({
    ...provider,
    models: provider.models.map((model) => ({
      ...model,
      efforts: model.slug === "fake-slow" ? ["medium", "high"] : ["low", "medium", "high"],
      defaultEffort: "high",
    })),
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
  const row = await ctx.page.pick(OPTION, { text: name, exact: true });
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
  await page.waitForSelector(MODEL, 20_000);
  await Bun.sleep(600);
};

const checkEffort = async (ctx: ScenarioContext, theme: string, width: number) => {
  const { page, check } = ctx;
  const where = `${theme} ${width}px`;
  await homeIn(ctx, theme, width);
  await openPicker(ctx);
  if (width >= 640) {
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
      `${where}: reopened, the card still shows the applied effort`,
      reopened === "Medium",
      reopened,
    );
    await page.press("Escape");
    await page.waitForGone(OPTION, 5_000);
  } else {
    await ctx.shot(`picker-${theme}-${width}`);
    await page.press("Escape");
    await page.waitForGone(OPTION, 5_000);
  }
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
    await ctx.page.resize(1440, 900);
  },
};

export const MODEL_PICKER_MODE_SCENARIOS: ReadonlyArray<Scenario> = [modelPickerModes];
