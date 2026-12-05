import { getThreadDetail, turnsOf, waitForThread } from "./fixtures.ts";
import { asRecord, getString, type JsonRecord } from "./json.ts";
import { js, mcpDirective, type Scenario, type ScenarioContext } from "./scenarioKit.ts";
import {
  type CrewSeed,
  delegateFromCaptain,
  settleCrew,
  startCaptain,
  WAITING_LINE,
} from "./scenariosCrew.ts";

const CAPTAIN = "Captain Bounce";
const INTERNAL_TEXT = ["Worker question from", "Reply directly in this message", "Which port"];

const bounceTurnsOf = (detail: JsonRecord) =>
  turnsOf(detail).filter((turn) => String(turn.userMessage).includes(INTERNAL_TEXT[0] ?? ""));

const readView = async (ctx: ScenarioContext) =>
  asRecord(
    await ctx.page.eval(`(() => {
      const column = document.querySelector("[data-turn-id]")?.closest('[class*="max-w-composer"]');
      const row = [...document.querySelectorAll('aside li button, nav li button, li button')]
        .find((el) => el.textContent.includes(${js(CAPTAIN)}));
      return {
        turnIds: [...document.querySelectorAll("[data-turn-id]")].map((el) => el.dataset.turnId),
        transcript: column?.innerText ?? "",
        subtitle: row?.lastElementChild?.lastElementChild?.textContent.trim() ?? "",
      };
    })()`),
    "agentView",
  );

const appears = (ctx: ScenarioContext, expression: string) =>
  ctx.page
    .waitFor(expression, 10_000)
    .then(() => true)
    .catch(() => false);

const waitingLineSaysAsking = (ctx: ScenarioContext, seed: CrewSeed) =>
  appears(
    ctx,
    `(() => {
      const text = document.querySelector(${js(WAITING_LINE)})?.textContent ?? "";
      return text.includes(${js(`Answering ${seed.key}`)});
    })()`,
  );

const waitingLineListsRunning = (ctx: ScenarioContext, seed: CrewSeed) =>
  appears(
    ctx,
    `(() => {
      const lead = document.querySelector(${js(WAITING_LINE)})?.textContent ?? "";
      const workers = document.querySelector("[data-crew-workers]")?.textContent ?? "";
      return lead === "Waiting on the crew" && workers.includes(${js(`${seed.key} working`)});
    })()`,
  );

const openCaptain = async (ctx: ScenarioContext, seed: CrewSeed) => {
  await ctx.page.goto(ctx.url(`/bots/${seed.agentId}`));
  await ctx.page.waitForSelector(WAITING_LINE, 20_000);
  await Bun.sleep(400);
};

const checkHidden = async (ctx: ScenarioContext, when: string, expected: JsonRecord) => {
  const view = await readView(ctx);
  const transcript = String(view.transcript);
  ctx.check(
    `[${when}] The transcript shows the same turns`,
    js(view.turnIds) === js(expected.turnIds),
    { shown: view.turnIds, expected: expected.turnIds },
  );
  ctx.check(
    `[${when}] The transcript has no text of the question or its answer`,
    transcript.length > 0 && INTERNAL_TEXT.every((text) => !transcript.includes(text)),
    transcript,
  );
  ctx.check(`[${when}] The sidebar subtitle is unchanged`, view.subtitle === expected.subtitle, {
    shown: view.subtitle,
    expected: expected.subtitle,
  });
};

const bounceTurns: Scenario = {
  id: 37,
  name: "The Captain's answer to a worker stays out of the user's chat and sidebar",
  run: async (ctx) => {
    const { h, check } = ctx;
    const captain = await startCaptain(ctx, CAPTAIN, "Plan the bounce");
    const seed = await delegateFromCaptain(
      ctx,
      captain,
      "Port worker",
      "Build the server [slow:20]",
    );
    const ask = async (question: string) =>
      asRecord(
        await h.apiOk("POST", `/api/delegations/${seed.delegationId}/ask`, { question }),
        "question",
      );

    await openCaptain(ctx, seed);
    const before = await readView(ctx);
    check(
      "The sidebar subtitle starts as the Captain's reply to the user",
      String(before.subtitle).includes("Plan the bounce"),
      before,
    );
    check(
      "The transcript starts with the user's turn only",
      js(before.turnIds).split(",").length === 1,
    );

    const firstAsk = ask("Which port? [slow:3]");
    const running = await waitForThread(h, seed.primaryThreadId, (detail) =>
      bounceTurnsOf(detail).some((turn) => turn.status === "running"),
    );
    check(
      "The Captain answers in a turn with origin bounce",
      bounceTurnsOf(running).every((turn) => turn.origin === "bounce"),
      bounceTurnsOf(running).map((turn) => turn.origin),
    );
    check(
      "While the Captain answers, its line says which worker it is answering",
      await waitingLineSaysAsking(ctx, seed),
    );
    await Bun.sleep(800);
    await checkHidden(ctx, "answering", before);
    await ctx.shot("answering");

    const first = await firstAsk;
    check(
      "The worker receives the Captain's answer",
      first.status === "answered" && String(first.answer).includes("fake-acp"),
      first,
    );
    check(
      "After the answer the Lead waits on the crew and the workers line names the worker",
      await waitingLineListsRunning(ctx, seed),
    );
    await checkHidden(ctx, "answered", before);

    const toolAnswer = mcpDirective("scuttle_task_answer", {
      delegationId: seed.delegationId,
      answer: "Use port 4100",
    });
    const second = await ask(`Which port now? ${toolAnswer}`);
    check("The worker receives an answer sent with the tool", second.answer === "Use port 4100");
    const settled = await waitForThread(h, seed.primaryThreadId, (detail) => {
      const turns = bounceTurnsOf(detail);
      return turns.length === 2 && turns.every((turn) => turn.status === "completed");
    });
    await Bun.sleep(400);
    await checkHidden(ctx, "answered with the tool", before);
    await ctx.shot("answered");

    await openCaptain(ctx, seed);
    await checkHidden(ctx, "reloaded", before);

    await settleCrew(ctx, seed);
    const woken = turnsOf(await getThreadDetail(h, seed.primaryThreadId)).at(-1) ?? {};
    check("The finished worker still wakes the Captain", woken.origin === "system", woken.origin);
    await ctx.page.waitForSelector(`[data-turn-id=${js(getString(woken, "id", "turn"))}]`, 10_000);
    await Bun.sleep(400);
    const after = await readView(ctx);
    const hidden = bounceTurnsOf(settled).map((turn) => turn.id);
    check(
      "The wake-up turn joins the transcript without the bounce turns",
      Array.isArray(after.turnIds) &&
        after.turnIds.length === 2 &&
        hidden.every((id) => !js(after.turnIds).includes(String(id))),
      after.turnIds,
    );
    check(
      "The sidebar subtitle moves to the wake-up reply",
      after.subtitle !== before.subtitle &&
        INTERNAL_TEXT.every((text) => !String(after.subtitle).includes(text)),
      after.subtitle,
    );
    await ctx.shot("woken");
  },
};

export const BOUNCE_SCENARIOS: ReadonlyArray<Scenario> = [bounceTurns];
