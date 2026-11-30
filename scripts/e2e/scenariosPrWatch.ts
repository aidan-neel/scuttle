import { createAgent } from "./fixtures.ts";
import type { Scenario } from "./scenarioKit.ts";

const REMOTE = "https://github.com/scuttle-e2e/fixture.git";
const PR_URL = "https://github.com/scuttle-e2e/fixture/pull/42";
const REQUEST_DOOR = 'header button[aria-label^="Pull request #42"]';
const WATCH_ROW = 'section[aria-label="Watched pull requests"] li';
// The isolated HOME has no forge login, so the real listing would answer 401.
const STUB_PR_LIST = `(() => {
  const real = window.fetch.bind(window);
  window.fetch = (input, init) =>
    String(input).includes("/git/pull-requests")
      ? Promise.resolve(Response.json({ forge: "github", authSource: "gh-cli", items: [] }))
      : real(input, init);
})()`;

const agentPrWatch: Scenario = {
  id: 21,
  name: "Agent view shows the agent's PR watches",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const git = (...args: ReadonlyArray<string>) =>
      Bun.spawnSync(["git", "-C", fx.repoDir, ...args], { stdout: "pipe", stderr: "pipe" });
    git("remote", "add", "origin", REMOTE);
    try {
      const { agentId, primaryThreadId } = await createAgent(h, fx, "Watcher Agent");
      await h.apiOk("POST", "/api/pr-watches", {
        threadId: primaryThreadId,
        url: PR_URL,
        until: "merged",
      });

      await page.goto(ctx.url(`/agents/${agentId}`));
      const hasDoor = await page
        .waitForSelector(REQUEST_DOOR, 10_000)
        .then(() => true)
        .catch(() => false);
      check("Agent header's pull request door names the watched PR", hasDoor);
      if (!hasDoor) return;
      await page.eval(STUB_PR_LIST);
      await page.click(REQUEST_DOOR);
      const listed = await page
        .waitFor(
          `[...document.querySelectorAll('${WATCH_ROW}')].some((el) => el.textContent.includes("#42") && el.textContent.includes("Until merged"))`,
          8_000,
        )
        .then(() => true)
        .catch(() => false);
      check("Pull request panel lists the agent's watch", listed);
      await ctx.shot("agent-pr-watch");
      await page.press("Escape");
    } finally {
      git("remote", "remove", "origin");
    }
  },
};

export const PR_WATCH_SCENARIOS: ReadonlyArray<Scenario> = [agentPrWatch];
