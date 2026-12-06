import { createAgent, waitForIdle } from "./fixtures.ts";
import { asRecord, getString, isRecord, type JsonRecord, records } from "./json.ts";
import { checkHandoffMotion, SAMPLE_HANDOFF } from "./handoffMotion.ts";
import { js, type Scenario, type ScenarioContext, succeeds, within } from "./scenarioKit.ts";

export const WAITING_LINE = '[role="group"][aria-label="Waiting on workers"]';
const BRIEF_CARD = 'section[aria-label="Brief"]';
const CREW_KEY = /^[A-Z][A-Z0-9]*-\d+$/;

export interface CrewSeed {
  readonly agentId: string;
  readonly primaryThreadId: string;
  readonly delegationId: string;
  readonly childThreadId: string;
  readonly key: string;
  readonly title: string;
  readonly brief: string;
}

const delegationList = (value: unknown): ReadonlyArray<JsonRecord> =>
  Array.isArray(value)
    ? records(value, "delegations")
    : records(asRecord(value, "delegations").delegations, "delegations");

export const startCaptain = async (ctx: ScenarioContext, name: string, prompt: string) => {
  const captain = await createAgent(ctx.h, ctx.fx, name);
  await ctx.h.apiOk("POST", `/api/threads/${captain.primaryThreadId}/turns`, { prompt });
  await waitForIdle(ctx.h, captain.primaryThreadId);
  return captain;
};

export const delegateFromCaptain = async (
  { h, fx }: ScenarioContext,
  { agentId, primaryThreadId }: Pick<CrewSeed, "agentId" | "primaryThreadId">,
  title: string,
  brief: string,
): Promise<CrewSeed> => {
  const created = asRecord(
    await h.apiOk("POST", `/api/agents/${agentId}/delegations`, {
      role: "small",
      kind: "task",
      title,
      brief,
      runtime: "local",
      modelSelection: fx.model,
    }),
    "delegation",
  );
  const delegation = isRecord(created.delegation) ? created.delegation : created;
  const id = getString(delegation, "id", "delegation");
  const childThreadId = getString(delegation, "childThreadId", "delegation");
  const key = getString(delegation, "key", "delegation");
  return { agentId, primaryThreadId, delegationId: id, childThreadId, key, title, brief };
};

export const startCaptainCrew = async (
  ctx: ScenarioContext,
  name: string,
  title: string,
  brief: string,
): Promise<CrewSeed> =>
  delegateFromCaptain(ctx, await startCaptain(ctx, name, "Plan the crew"), title, brief);

/** Waits for the worker to finish and for the captain's wake-up turn about it to settle. */
export const settleCrew = async (ctx: ScenarioContext, seed: CrewSeed) => {
  const deadline = Date.now() + 30_000;
  let status = "running";
  let notified = false;
  while (Date.now() < deadline) {
    const list = delegationList(
      await ctx.h.apiOk("GET", `/api/agents/${seed.agentId}/delegations`),
    );
    const delegation = list.find((d) => d.id === seed.delegationId);
    status = String(delegation?.status ?? "missing");
    notified = delegation?.parentNotifiedAt !== undefined;
    if (status === "completed" && notified) break;
    await Bun.sleep(250);
  }
  if (status !== "completed")
    throw new Error(`Delegation ${seed.key} did not complete (${status})`);
  if (!notified) throw new Error(`Delegation ${seed.key} never woke its captain`);
  await waitForIdle(ctx.h, seed.childThreadId);
  await waitForIdle(ctx.h, seed.primaryThreadId);
};

const openCaptain = async (ctx: ScenarioContext, seed: CrewSeed) => {
  await ctx.page.goto(ctx.url(`/bots/${seed.agentId}`));
  await ctx.page.waitForSelector("[data-crew-handoff]", 20_000);
  await Bun.sleep(400);
};

const COLOR_KIT = `
  const toRgb = (color) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const g = canvas.getContext("2d");
    g.fillStyle = color;
    g.fillRect(0, 0, 1, 1);
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  const tokenColor = (name) => {
    const probe = document.createElement("span");
    probe.style.color = "var(" + name + ")";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return toRgb(color);
  };
  const colorOf = (el) => toRgb(getComputedStyle(el).color);
`;

type Rgb = readonly [number, number, number];

const rgbOf = (value: unknown): Rgb => {
  const list = Array.isArray(value) ? value.map(Number) : [];
  return [list[0] ?? 0, list[1] ?? 0, list[2] ?? 0];
};

const sameColor = (a: Rgb, b: Rgb) => a.every((channel, i) => within(channel, b[i] ?? 0, 3));
const chroma = (c: Rgb) => Math.max(...c) - Math.min(...c);
const isBlueish = ([r, g, b]: Rgb) => b > r + 40 && b > g + 20;

const replyLink = (seed: CrewSeed) =>
  `article[data-turn-id] .response-prose a[href=${js(`/threads/${seed.childThreadId}`)}]`;

const inlineLinkAndHoverCard: Scenario = {
  id: 14,
  name: "A worker key in a reply links with a hover card",
  run: async (ctx) => {
    const { page, check } = ctx;
    const seed = await startCaptainCrew(
      ctx,
      "Captain Link",
      "Hover layout worker",
      "Report on the hover layout [slow:1]",
    );
    await settleCrew(ctx, seed);
    check("Delegation key is a PREFIX-N work key", CREW_KEY.test(seed.key), seed.key);
    await ctx.h.apiOk("POST", `/api/threads/${seed.primaryThreadId}/turns`, {
      prompt: `How did ${seed.key} go?`,
    });
    await waitForIdle(ctx.h, seed.primaryThreadId);
    await openCaptain(ctx, seed);
    const link = replyLink(seed);
    await page.waitForSelector(link, 10_000);
    const probe = asRecord(
      await page.eval(`(() => {
        ${COLOR_KIT}
        const link = document.querySelector(${js(link)});
        const icon = link.querySelector("svg");
        const line = link.closest(".response-prose");
        return {
          text: link.textContent.trim(),
          link: colorOf(link),
          icon: icon ? colorOf(icon) : null,
          line: colorOf(line),
          fg: tokenColor("--color-fg"),
          token: tokenColor("--color-input"),
        };
      })()`),
      "linkProbe",
    );
    const linkColor = rgbOf(probe.link);
    const iconColor = rgbOf(probe.icon);
    check("Inline crew link shows the delegation key", probe.text === seed.key, {
      text: probe.text,
      key: seed.key,
    });
    check("Crew link renders a glyph icon", probe.icon !== null);
    check(
      "Crew key uses the link accent token (--color-input)",
      sameColor(linkColor, rgbOf(probe.token)),
      probe,
    );
    check("Crew key is blue", isBlueish(linkColor), linkColor);
    check(
      "Crew key color differs from surrounding text",
      !sameColor(linkColor, rgbOf(probe.line)) && !sameColor(linkColor, rgbOf(probe.fg)),
      probe,
    );
    check(
      "Crew glyph is neutral (not accent-colored)",
      chroma(iconColor) <= 24 && !sameColor(iconColor, linkColor),
      {
        icon: iconColor,
        link: linkColor,
      },
    );
    await ctx.shot("inline-link");

    await page.hover(link);
    const popupSel = await page
      .waitFor(
        `(() => {
          const el = [...document.querySelectorAll("[data-open]")].find((node) => String(node.className).includes("bg-menu") && node.getBoundingClientRect().height > 20 && node.textContent.includes(${js(seed.title)}));
          if (!el) return null;
          el.setAttribute("data-e2e-crew-card", "");
          return true;
        })()`,
        4_000,
      )
      .then(() => true)
      .catch(() => false);
    check("Hovering crew link opens its hover card", popupSel);
    if (!popupSel) return;
    await Bun.sleep(400);
    const card = asRecord(
      await page.eval(`(() => {
        const popup = document.querySelector("[data-e2e-crew-card]");
        const rows = [...(popup.firstElementChild?.children ?? [])];
        const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
        const [header, title, meta, extra] = rows;
        const keySpan = header ? [...header.querySelectorAll("span")].find((s) => s.textContent.trim() === ${js(seed.key)}) : null;
        const avatar = header?.firstElementChild;
        return {
          rowCount: rows.length,
          rows: rows.map((el) => ({ ...box(el), tag: el.tagName, text: el.textContent.trim() })),
          headerHasKey: Boolean(keySpan),
          avatarBeforeKey: Boolean(avatar && keySpan && avatar !== keySpan && (avatar.tagName === "svg" || avatar.tagName === "IMG" || avatar.classList.contains("bot-identicon")) && (avatar.compareDocumentPosition(keySpan) & Node.DOCUMENT_POSITION_FOLLOWING)),
          headerText: header?.textContent ?? "",
          titleWeight: title ? Number(getComputedStyle(title).fontWeight) : 0,
          metaWeight: meta ? Number(getComputedStyle(meta).fontWeight) : 0,
          semibold: Number(getComputedStyle(document.documentElement).getPropertyValue("--font-weight-semibold")),
          titleText: title?.textContent.trim() ?? "",
          metaText: meta?.textContent ?? "",
          extraText: extra?.textContent.trim() ?? "",
          extraBorder: extra ? getComputedStyle(extra).borderTopWidth : "",
        };
      })()`),
      "hoverCard",
    );
    const rows = records(card.rows, "hoverCard.rows");
    const tops = rows.map((row) => Number(row.top));
    const bottoms = rows.map((row) => Number(row.bottom));
    check("Hover card has header, title, meta and summary rows", card.rowCount === 4, rows);
    check("Header row shows the key", card.headerHasKey === true, card.headerText);
    check(
      "Header row leads with the parent avatar",
      card.avatarBeforeKey === true,
      card.headerText,
    );
    check(
      "Header row shows the status",
      String(card.headerText).includes("Finished"),
      card.headerText,
    );
    check("Title row shows the delegation title", card.titleText === seed.title, card.titleText);
    check(
      "Title uses the theme semibold weight and outweighs the meta row",
      Number(card.titleWeight) === Number(card.semibold) &&
        Number(card.titleWeight) > Number(card.metaWeight),
      { title: card.titleWeight, meta: card.metaWeight, semibold: card.semibold },
    );
    const metaText = String(card.metaText);
    check(
      "Meta row shows project, runtime, branch and model",
      metaText.includes("repo") &&
        metaText.includes("Local") &&
        metaText.includes("main") &&
        metaText.includes(ctx.fx.model.model),
      metaText,
    );
    check(
      "Summary section is separated and non-empty",
      String(card.extraText).length > 0 && card.extraBorder !== "0px",
      { text: card.extraText, border: card.extraBorder },
    );
    check(
      "Rows stack top-to-bottom: header → title → meta → summary",
      tops.length === 4 &&
        tops.every(
          (top, i) => i === 0 || (top > (tops[i - 1] ?? 0) && top >= (bottoms[i - 1] ?? 0) - 1),
        ),
      { tops, bottoms },
    );
    await ctx.shot("hover-card");
    await page.moveAway();
  },
};

const lifecycleAndBriefCard: Scenario = {
  id: 15,
  name: "Handoff line + brief-first crew header card",
  run: async (ctx) => {
    const { page, check } = ctx;
    const phrase = "Audit the centered crew lifecycle";
    const seed = await startCaptainCrew(
      ctx,
      "Captain Lines",
      "Lifecycle worker",
      `${phrase} [slow:12]`,
    );
    await openCaptain(ctx, seed);
    const docked = await succeeds(
      page.waitFor(
        `document.querySelector("[data-bot-tail] [data-crew-workers]")?.textContent.includes(${js(`${seed.key} working`)})`,
        10_000,
      ),
    );
    check("The workers line ends the transcript and names the worker", docked);
    const tail = String(await page.text("[data-bot-tail]"));
    check(
      "The Lead waits on the crew and the tail names the worker once",
      String(await page.text(`[data-bot-tail] ${WAITING_LINE}`)).trim() === "Waiting on the crew" &&
        tail.split(seed.key).length === 2,
      tail,
    );
    check(
      "The turn that delegated says who it handed off to",
      String(await page.text("[data-crew-handoff]").catch(() => "")).includes(
        `Handed off to ${seed.key}`,
      ),
      await page.text("[data-crew-handoff]").catch(() => null),
    );
    const toggle = "[data-crew-handoff] button[aria-expanded]";
    check(
      "The handoff line starts collapsed",
      (await page.eval(`document.querySelector(${js(toggle)})?.getAttribute("aria-expanded")`)) ===
        "false",
    );
    await page.click(toggle);
    const workerRow = `[data-crew-handoff] [aria-label="Workers"] a[href=${js(`/threads/${seed.childThreadId}`)}]`;
    check(
      "Opening it lists the worker with a link to its thread",
      await succeeds(page.waitForSelector(workerRow, 5_000)),
    );
    check("Opening it leaves the crew rail closed", !(await page.exists("[data-crew-rail]")));
    await Bun.sleep(300);
    await ctx.shot("handoff-open");
    await ctx.shot("waiting");
    await page.eval(SAMPLE_HANDOFF);
    const joined = await delegateFromCaptain(ctx, seed, "Second worker", "Second brief [slow:1]");
    await page.waitFor(
      `document.querySelector("[data-crew-handoff] > button")?.textContent.includes("Handed off to 2 workers")`,
      10_000,
    );
    const joinedHref = `/threads/${joined.childThreadId}`;
    await page.waitForSelector(
      `[data-crew-handoff] [aria-label="Workers"] a[href=${js(joinedHref)}]`,
    );
    await Bun.sleep(600);
    await checkHandoffMotion(ctx, joinedHref);
    await ctx.shot("handoff-joined");
    await settleCrew(ctx, seed);
    const roundDone = await succeeds(page.waitForGone("[data-crew-workers]", 10_000));
    check("The crew line leaves once the worker finishes", roundDone);
    check(
      "The handoff line stays once the worker finishes",
      String(await page.text("[data-crew-handoff]").catch(() => "")).includes(seed.key),
    );
    await ctx.shot("handoff-finished");

    await page.goto(ctx.url(`/threads/${seed.childThreadId}`));
    await page.waitFor(`location.pathname === ${js(`/threads/${seed.childThreadId}`)}`, 10_000);
    await page.moveAway();
    const cardShown = await succeeds(page.waitForSelector(BRIEF_CARD, 10_000));
    check("Worker thread renders the crew brief card", cardShown);
    if (!cardShown) return;
    await page.waitFor(`document.body.innerText.includes(${js("fake-acp model=")})`, 10_000);
    await Bun.sleep(400);
    const brief = asRecord(
      await page.eval(`(() => {
        const card = document.querySelector(${js(BRIEF_CARD)});
        const column = card.parentElement;
        const count = (text) => text.split(${js(phrase)}).length - 1;
        const later = [...column.children].filter((el) => el !== card && el.getBoundingClientRect().height > 0);
        return {
          first: column.firstElementChild === card,
          cardTop: card.getBoundingClientRect().top,
          laterTops: later.map((el) => el.getBoundingClientRect().top),
          cardText: card.innerText,
          title: card.querySelector("h2")?.textContent.trim() ?? "",
          inCard: count(card.innerText),
          inColumn: count(column.innerText),
          inBody: count(document.body.innerText),
        };
      })()`),
      "briefCard",
    );
    const laterTops = Array.isArray(brief.laterTops) ? brief.laterTops.map(Number) : [];
    check(
      "Brief card is the first block of the worker conversation",
      brief.first === true && laterTops.every((top) => top > Number(brief.cardTop)),
      brief,
    );
    check("Brief card shows the delegation title", brief.title === seed.title, brief.title);
    check("Brief card header shows the crew key", String(brief.cardText).includes(seed.key));
    check("Brief text renders inside the card", brief.inCard === 1, brief.cardText);
    check(
      "Raw brief user bubble is hidden (brief text appears exactly once)",
      brief.inColumn === 1 && brief.inBody === 1,
      { inCard: brief.inCard, inColumn: brief.inColumn, inBody: brief.inBody },
    );
    await ctx.shot("brief-card");
  },
};

export const CREW_SCENARIOS: ReadonlyArray<Scenario> = [
  inlineLinkAndHoverCard,
  lifecycleAndBriefCard,
];
