import {
  createAgent,
  gitWorktrees,
  threadOf,
  turnsOf,
  waitForIdle,
  waitForThread,
} from "./fixtures.ts";
import { asRecord, getString, records, type JsonRecord } from "./json.ts";
import {
  bodyIncludes,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
} from "./scenarioKit.ts";

const directive = (tool: string, args: JsonRecord): string =>
  `[mcp:${tool}|${Buffer.from(JSON.stringify(args)).toString("base64")}]`;

const delegationsOf = async (ctx: ScenarioContext, threadId: string) =>
  records(await ctx.h.apiOk("GET", `/api/threads/${threadId}/delegations`), "delegations");

const waitForWorker = async (ctx: ScenarioContext, threadId: string, title: string) => {
  for (let end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(150)) {
    const found = (await delegationsOf(ctx, threadId)).find((d) => d.title === title);
    if (found) return found;
  }
  throw new Error(`No worker titled "${title}" under thread ${threadId}`);
};

const messages = (detail: JsonRecord) => turnsOf(detail).map((turn) => String(turn.userMessage));

const swarm: Scenario = {
  id: 36,
  name: "Workers share one worktree, message each other, and start their own scouts",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const { primaryThreadId: captain } = await createAgent(h, fx, "Swarm Captain");
    const send = (prompt: string) => h.apiOk("POST", `/api/threads/${captain}/turns`, { prompt });

    const scout = directive("scuttle_delegate_task", {
      title: "Scout",
      brief: "Look around",
      role: "nano",
      shareWorktreeWith: "self",
    });
    await send(
      directive("scuttle_delegate_task", {
        title: "Api",
        brief: `Build the API ${scout} [slow:20]`,
      }),
    );
    const api = await waitForWorker(ctx, captain, "Api");
    const apiThread = getString(api, "childThreadId", "delegation");
    const apiKey = getString(api, "key", "delegation");
    await waitForIdle(h, captain);

    const peer = directive("scuttle_peer_message", {
      target: apiKey.toLowerCase(),
      message: "parse() moved to lib.ts",
    });
    await send(
      directive("scuttle_delegate_task", {
        title: "Ui",
        brief: `Build the UI ${directive("scuttle_team_list", {})} ${peer}`,
        role: "design",
        shareWorktreeWith: apiKey,
      }),
    );
    const ui = await waitForWorker(ctx, captain, "Ui");
    const uiThread = getString(ui, "childThreadId", "delegation");
    const uiKey = getString(ui, "key", "delegation");
    const uiDetail = await waitForThread(h, uiThread, (detail) =>
      turnsOf(detail).some((turn) => turn.status === "completed"),
    );
    const apiDetail = await waitForThread(
      h,
      apiThread,
      (detail) =>
        messages(detail).some((m) => m.startsWith("[Peer message")) &&
        turnsOf(detail).every((turn) => turn.status !== "running"),
      60_000,
    );
    const scoutRow = await waitForWorker(ctx, apiThread, "Scout");
    const scoutDetail = await waitForIdle(h, getString(scoutRow, "childThreadId", "delegation"));

    const path = getString(threadOf(apiDetail), "worktreePath", "thread");
    check(
      "The second worker and the scout run in the first worker's worktree and branch",
      [uiDetail, scoutDetail].every(
        (detail) =>
          threadOf(detail).worktreePath === path &&
          threadOf(detail).branch === threadOf(apiDetail).branch,
      ),
      [apiDetail, uiDetail, scoutDetail].map((d) => [threadOf(d).worktreePath, threadOf(d).branch]),
    );
    check(
      "The crew added one Git worktree",
      gitWorktrees(fx.repoDir).filter((wt) => wt.includes(path)).length === 1,
      gitWorktrees(fx.repoDir),
    );
    const uiReply = String(turnsOf(uiDetail)[0]?.assistantMessage);
    check(
      "scuttle_team_list names the peer with the shared worktree",
      uiReply.includes(`"key":"${apiKey}"`) && uiReply.includes(path),
      uiReply.slice(0, 900),
    );
    check(
      "A message to the running peer is queued",
      uiReply.includes('"delivery":"queued"'),
      uiReply.slice(-400),
    );
    const apiTurns = turnsOf(apiDetail);
    check(
      "The peer finishes its own turn, then handles the message as an agent turn",
      apiTurns[0]?.status === "completed" &&
        apiTurns.some(
          (turn) =>
            turn.origin === "agent" &&
            turn.status === "completed" &&
            turn.userMessage === `[Peer message from ${uiKey}]:\nparse() moved to lib.ts`,
        ),
      apiTurns.map((turn) => [turn.status, turn.origin, turn.userMessage]),
    );
    const selectionOf = (row: JsonRecord) => asRecord(row.modelSelection, "modelSelection");
    check(
      "Routine workers run without helper models and the design worker keeps them",
      selectionOf(api).helperModels === "off" &&
        selectionOf(scoutRow).helperModels === "off" &&
        selectionOf(ui).helperModels === undefined,
      [api, scoutRow, ui].map(selectionOf),
    );

    const settled = async () =>
      (await delegationsOf(ctx, captain)).every((d) => d.status === "completed");
    for (let end = Date.now() + 30_000; Date.now() < end && !(await settled());)
      await Bun.sleep(200);
    check("Every worker settles", await settled(), await delegationsOf(ctx, captain));
    const captainDetail = await waitForIdle(h, captain);
    check(
      "The Captain's crew holds its own workers only",
      (await delegationsOf(ctx, captain)).length === 2 &&
        !messages(captainDetail).some((m) => m.startsWith("[Peer message")),
    );

    await openThread(ctx, apiThread);
    await bodyIncludes(page, "parse() moved to lib.ts");
    check(
      "The thread credits the peer message to the peer",
      (await page.eval(
        `[...document.querySelectorAll("[data-user-message]")].some((el) => el.textContent.includes(${js(`From ${uiKey}`)}))`,
      )) === true,
    );
    await ctx.shot("peer-message");
  },
};

export const SWARM_SCENARIOS: ReadonlyArray<Scenario> = [swarm];
