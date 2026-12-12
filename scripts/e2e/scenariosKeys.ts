import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, createProject, initGitRepo, waitForIdle } from "./fixtures.ts";
import { asRecord, getString, records } from "./json.ts";
import {
  COMPOSER,
  js,
  type Scenario,
  type ScenarioContext,
  succeeds,
  typeInComposer,
} from "./scenarioKit.ts";
import { delegateFromCaptain, settleCrew, startCaptain } from "./scenariosCrew.ts";

const ENTITY_LINKS = 'a[href^="/threads/"], a[href^="/issues"]';

const LAST_REPLY = `[...document.querySelectorAll("article[data-turn-id]")].at(-1)`;

const replyLinks = `[...(${LAST_REPLY}?.querySelectorAll(${js(ENTITY_LINKS)}) ?? [])]
  .filter((a) => !a.closest("[data-user-message]"))
  .map((a) => a.textContent.trim())`;

const createIssue = async (ctx: ScenarioContext, agentId: string, title: string) =>
  getString(
    asRecord(await ctx.h.apiOk("POST", `/api/agents/${agentId}/issues`, { title }), "issue"),
    "key",
    "issue",
  );

const showsLinks = (ctx: ScenarioContext, expected: ReadonlyArray<string>) =>
  ctx.page
    .waitFor(`${replyLinks}.join() === ${js(expected.join())}`, 10_000)
    .then(() => true)
    .catch(() => false);

const recordStream = (ctx: ScenarioContext) =>
  ctx.page.eval(`(() => {
    performance.clearResourceTimings();
    window.__keyFrames = [];
    new MutationObserver(() => {
      const article = ${LAST_REPLY};
      if (!article) return;
      const reply = [...article.querySelectorAll(".response-prose")].at(-1)?.innerText ?? "";
      const typing = article.querySelector("[data-typing-bubble]") !== null;
      window.__keyFrames.push({ turn: article.dataset.turnId, text: reply, typing, links: ${replyLinks} });
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  })()`);

const bareKeys: Scenario = {
  id: 47,
  name: "Bare keys link in chat without flicker",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const captain = await startCaptain(ctx, "Captain Keys", "Plan the keys");
    const done = await delegateFromCaptain(ctx, captain, "Finished", "Finished brief [slow:1]");
    await settleCrew(ctx, done);
    const running = await delegateFromCaptain(ctx, captain, "Running", "Running brief [slow:120]");
    const issue = await createIssue(ctx, captain.agentId, "Key target");
    const bump = (k: string) => k.replace(/\d+$/, (n) => String(Number(n) + 1));
    const next = bump(issue);

    const otherProject = await createProject(
      h,
      initGitRepo(NodePath.join(h.tempRoot, "elsewhere")),
    );
    const other = await createAgent(h, fx, "Elsewhere", { projectId: otherProject });
    const foreign = await createIssue(ctx, other.agentId, "Another project's issue");

    const key = running.key;
    const reply = [
      `Pending: ${key} and ${done.key}'s review. Issue ${issue}, next ${next}.`,
      `Code \`${key}\`, paths src/${key}.ts and scuttle/${key}-fix, a name ${key}-fix.`,
      `Address https://example.com/${key} and [notes on ${key}](https://example.com/notes).`,
      `Not ours: ${foreign}, UTF-8, REPO-9999, x${key}.`,
      `Typing ${key}⏸2 now.`,
    ].join("\n\n");
    const replyPath = NodePath.join(h.tempRoot, "bare-keys.md");
    NodeFS.writeFileSync(replyPath, reply);

    await page.goto(ctx.url(`/bots/${captain.agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);
    await Bun.sleep(600);
    await recordStream(ctx);
    await h.apiOk("POST", `/api/threads/${captain.primaryThreadId}/turns`, {
      prompt: `Report [stream:${replyPath}]`,
    });
    await page.waitFor(`${LAST_REPLY}?.innerText.includes("now.")`, 40_000);
    await waitForIdle(h, captain.primaryThreadId);

    const expected = [key, done.key, issue];
    check(
      "Only this project's bare keys link, outside code, links, URLs, paths and longer words",
      await showsLinks(ctx, expected),
      await page.eval(replyLinks),
    );
    const frames = records(
      await page.eval(`(() => {
        const turn = ${LAST_REPLY}.dataset.turnId;
        return window.__keyFrames.filter((frame) => frame.turn === turn);
      })()`),
      "frames",
    );
    const linksOf = (frame: (typeof frames)[number]) =>
      Array.isArray(frame.links) ? frame.links.map(String) : [];
    const typing = frames.filter(
      (frame) => frame.typing && String(frame.text).includes("Not ours:"),
    );
    const partial = frames.find((frame) => {
      const text = String(frame.text);
      return text.includes("Typing ") && !text.includes(`Typing ${key}2 now.`);
    });
    check(
      "An unfinished key stays hidden while delivered messages keep their links",
      typing.length > 0 && !partial && typing.every((f) => linksOf(f).join() === expected.join()),
      { frames: typing.length, partial, links: typing.map(linksOf).at(-1) },
    );
    const flickered = frames.find((frame) => {
      const links = linksOf(frame);
      return links.join() !== expected.slice(0, links.length).join();
    });
    check(
      "While streaming, links only appear, each once and for good",
      new Set(frames.map((frame) => frame.text)).size >= reply.split("\n\n").length &&
        flickered === undefined,
      { frames: frames.length, flickered: flickered && linksOf(flickered) },
    );
    const lookups = await page.eval(`performance.getEntriesByType("resource")
      .map((entry) => new URL(entry.name).pathname)
      .filter((path) => /\\/(delegations|issues)\\b/.test(path))`);
    check(
      "Rendering the keys requests nothing per key",
      Array.isArray(lookups) && lookups.length === 0,
      lookups,
    );

    const spinners = await page.eval(`(() => {
      const find = (text) => [...${LAST_REPLY}.querySelectorAll(${js(ENTITY_LINKS)})].find((a) => a.textContent.trim() === text);
      return [${js(key)}, ${js(done.key)}].map((text) => find(text) !== undefined && find(text).querySelector(".bot-identicon") === null);
    })()`);
    check("Worker links in prose carry no face", js(spinners) === js([true, true]), spinners);

    const later = await delegateFromCaptain(ctx, captain, "Later", "Later brief [slow:120]");
    // The worker's tracking issue takes the next key, and the worker the one after it.
    check(
      "A key links without a reload once its work starts",
      later.key === bump(next) && (await showsLinks(ctx, [...expected, next])),
      { later: later.key, next, links: await page.eval(replyLinks) },
    );

    const copied = await page.eval(`(() => {
      const paragraph = [...${LAST_REPLY}.querySelectorAll("p")].find((p) => p.textContent.startsWith("Pending:"));
      getSelection().selectAllChildren(paragraph);
      const text = getSelection().toString();
      getSelection().removeAllRanges();
      return text;
    })()`);
    check(
      "Copying gives the plain keys",
      copied === `Pending: ${key} and ${done.key}'s review. Issue ${issue}, next ${next}.`,
      copied,
    );
    await ctx.shot("reply");

    const link = `article[data-turn-id] a[href=${js(`/threads/${running.childThreadId}`)}]`;
    await page.hover(link);
    const card = await succeeds(
      page.waitFor(
        `[...document.querySelectorAll("[data-open]")].some((el) => String(el.className).includes("bg-menu") && el.textContent.includes("Running"))`,
        4_000,
      ),
    );
    check("Hovering a bare key opens its card", card);
    await ctx.shot("hover");
    await page.moveAway();

    await typeInComposer(page, `Check ${key} and ${issue}, not \`${done.key}\``);
    await page.press("Enter");
    const bubbleLinks = `[...(${LAST_REPLY}?.querySelectorAll("[data-user-bubble] a") ?? [])].map((a) => a.textContent.trim())`;
    const typed = await succeeds(
      page.waitFor(`${bubbleLinks}.join() === ${js([key, issue].join())}`, 10_000),
    );
    check("A typed message links its keys, but not in code", typed, await page.eval(bubbleLinks));
    await waitForIdle(h, captain.primaryThreadId);
    await Bun.sleep(400);
    await ctx.shot("typed");

    await page.click(`[data-user-bubble] a[href=${js(`/threads/${running.childThreadId}`)}]`);
    const opened = await succeeds(
      page.waitFor(`location.pathname === ${js(`/threads/${running.childThreadId}`)}`, 10_000),
    );
    check("Clicking a bare key opens the worker", opened);

    for (const seed of [running, later]) {
      await h.apiOk("POST", `/api/delegations/${seed.delegationId}/cancel`);
    }
    await waitForIdle(h, captain.primaryThreadId);
  },
};

export const KEY_SCENARIOS: ReadonlyArray<Scenario> = [bareKeys];
