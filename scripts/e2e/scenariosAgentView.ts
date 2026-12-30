import { createAgent, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asRecord, asString } from "./json.ts";
import { type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";

const VIEW = "[data-agent-view]";
const DIALOG = "[data-agent-view-dialog]";

const COUNTING_PAGE = `<!doctype html><title>Checkout</title>
<body style="margin:0;background:#f4f1ea;font:600 96px sans-serif;display:grid;place-items:center;height:100vh">
<main>Step <span id="n">1</span></main>
<script>let n = 1; setInterval(() => { document.getElementById("n").textContent = ++n; }, 400);</script>`;

const pictureOf = (selector: string) =>
  `(() => { const img = document.querySelector('${selector} img'); return img?.complete && img.naturalWidth > 0 ? img.src : null; })()`;

const pictureChanges = async (ctx: ScenarioContext, selector: string, withinMs: number) => {
  const before = asString(await ctx.page.eval(pictureOf(selector)), "picture");
  const next = pictureOf(selector);
  return succeeds(
    ctx.page.waitFor(`${next} !== null && ${next} !== ${JSON.stringify(before)}`, withinMs),
  );
};

const LAYOUT = `(() => {
  const view = document.querySelector("${VIEW}").getBoundingClientRect();
  const row = document.querySelector("${VIEW}").closest("li");
  const clock = row.querySelector("[data-live-elapsed]")?.getBoundingClientRect();
  const mark = row.querySelector("[data-row-status]")?.getBoundingClientRect();
  const words = row.querySelector("[data-live-subtitle]")?.getBoundingClientRect();
  return {
    width: view.width, height: view.height, rowHeight: row.getBoundingClientRect().height,
    leftOfClock: clock !== undefined && view.right <= clock.left,
    leftOfMark: mark !== undefined && view.right <= mark.left,
    rightOfWords: words !== undefined && words.right <= view.left,
  };
})()`;

const watchAgent: Scenario = {
  id: 108,
  name: "A working agent's row shows its browser live, and opens it large",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const site = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response(COUNTING_PAGE, { headers: { "Content-Type": "text/html" } }),
    });
    try {
      const lead = await createAgent(h, fx, "CEO");
      await h.apiOk("POST", "/api/preview/tabs", {
        threadId: lead.primaryThreadId,
        port: site.port,
      });
      await page.resize(1440, 900);
      await page.goto(ctx.url("/"));
      await page.waitForSelector(`[data-agent-row="${lead.agentId}"]`, 20_000);
      check("An agent that isn't working shows no picture", !(await page.exists(VIEW)));
      const quiet = await page.eval(
        `document.querySelector('[data-agent-row="${lead.agentId}"]').closest("li").getBoundingClientRect().height`,
      );

      await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
        prompt: "Check the checkout page [silent][shell:14]",
      });
      await waitForRunning(h, lead.primaryThreadId);
      check(
        "Once it works, its row shows the page",
        await succeeds(page.waitFor(`${pictureOf(VIEW)} !== null`, 10_000)),
      );
      const layout = asRecord(await page.eval(LAYOUT), "layout");
      check(
        "The picture sits between the words and the spinner and clock, in a row of the same height",
        layout.leftOfClock === true &&
          layout.leftOfMark === true &&
          layout.rightOfWords === true &&
          layout.width === 44 &&
          layout.height === 28 &&
          layout.rowHeight === quiet,
        { ...layout, quiet },
      );
      await ctx.shot("row");
      await ctx.zoom("row-close", { x: 0, y: 60, width: 300, height: 260 }, 3);
      check("The small picture refreshes", await pictureChanges(ctx, VIEW, 8000));

      await page.click(VIEW);
      check(
        "Clicking it opens the page large",
        await succeeds(page.waitFor(`${pictureOf(DIALOG)} !== null`, 8000)),
      );
      check(
        "It opens the view, not the agent's chat",
        !String(await page.eval("location.pathname")).startsWith("/bots/"),
      );
      await Bun.sleep(400);
      await ctx.shot("live");
      check("The large picture refreshes", await pictureChanges(ctx, DIALOG, 5000));
      await page.press("+");
      const zoomed = `document.querySelector("${DIALOG} [data-image-zoom]")?.textContent`;
      check(
        "It zooms like other images",
        await succeeds(page.waitFor(`${zoomed} !== "Fit"`, 3000)),
      );
      const percent = await page.eval(zoomed);
      await pictureChanges(ctx, DIALOG, 5000);
      check("A refresh keeps the zoom", (await page.eval(zoomed)) === percent, percent);

      await waitForIdle(h, lead.primaryThreadId);
      check(
        "When the agent finishes, the open view keeps its last picture and says so",
        (await succeeds(
          page.waitFor(
            `document.querySelector('${DIALOG} [role="status"]')?.textContent === "Finished"`,
            8000,
          ),
        )) && (await page.eval(pictureOf(DIALOG))) !== null,
      );
      await ctx.shot("finished");
      await page.press("Escape");
      check(
        "Escape closes it, and the row's picture is gone",
        await succeeds(
          page.waitFor(
            `document.querySelector("${DIALOG}") === null && document.querySelector("${VIEW}") === null`,
            5000,
          ),
        ),
      );
    } finally {
      await site.stop(true);
    }
  },
};

export const AGENT_VIEW_SCENARIOS: ReadonlyArray<Scenario> = [watchAgent];
