import { captureAgentFootprint, findAgentResidue } from "./agentPurge.ts";
import {
  closeDialog,
  openProfileDialog,
  openSidebarProfileDialog,
  openTabLabels,
  readProfileDialog,
  removeAgentFromProfile,
} from "./agentRemovalUi.ts";
import { createAgent, gitWorktrees, waitForIdle } from "./fixtures.ts";
import { asRecord, getArray, getString, records } from "./json.ts";
import {
  bodyIncludes,
  navigateClient,
  networkFailuresOf,
  type Scenario,
  type ScenarioContext,
} from "./scenarioKit.ts";

const NAME = "Purge Captain";

const seedAgent = async ({ h, fx }: ScenarioContext) => {
  const { agentId, primaryThreadId } = await createAgent(h, fx, NAME, { runtime: "worktree" });
  await h.apiOk("POST", `/api/agents/${agentId}/turns`, { prompt: "Plan the purge" });
  await waitForIdle(h, primaryThreadId);
  const delegation = asRecord(
    await h.apiOk("POST", `/api/agents/${agentId}/delegations`, {
      role: "small",
      kind: "task",
      title: "Purge worker",
      brief: "Report back",
      runtime: "worktree",
      modelSelection: fx.model,
    }),
    "delegation",
  );
  const childThreadId = getString(delegation, "childThreadId", "delegation");
  await waitForIdle(h, childThreadId);
  await waitForIdle(h, primaryThreadId);
  await h.apiOk("POST", `/api/agents/${agentId}/memories`, {
    category: "fact",
    title: "Purge sentinel",
    content: "SENTINEL-PURGE",
    source: "user",
  });
  await h.apiOk("POST", `/api/agents/${agentId}/issues`, { title: "Purge issue", actor: "user" });
  await h.apiOk("PUT", "/api/model-tiers", {
    scope: { kind: "agent", agentId },
    config: { small: fx.model },
  });
  await h.apiOk("POST", "/api/schedules", {
    projectId: fx.projectId,
    threadId: primaryThreadId,
    name: "Purge check-in",
    prompt: "Check in",
    runAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  return { agentId, childThreadId };
};

const removeFromSidebar = async ({ h, fx, page, check, url }: ScenarioContext) => {
  const name = "Sidebar Captain";
  const { agentId } = await createAgent(h, fx, name, { runtime: "local" });
  await page.goto(url("/"));
  await bodyIncludes(page, name, 20_000);
  await openSidebarProfileDialog(page, name);
  await removeAgentFromProfile(page, name);
  const { status } = await h.api("GET", `/api/agents/${agentId}`);
  const body = String(await page.eval("document.body.innerText"));
  check("Remove agent works from the sidebar's profile dialog", status === 404, status);
  check("The sidebar drops the removed agent", !body.includes(name));
};

const purge: Scenario = {
  id: 25,
  name: "Profile dialog crew count + Remove agent purges everything quietly",
  run: async (ctx) => {
    const { h, fx, page, check, shot, url } = ctx;
    const worktreesBefore = gitWorktrees(fx.repoDir);
    const { agentId, childThreadId } = await seedAgent(ctx);
    const footprint = await captureAgentFootprint(h, fx.repoDir, agentId);
    const seededTables = [
      "agent_memories",
      "agent_issues",
      "agent_delegations",
      "scheduled_tasks",
      "model_tier_configs",
      "turns",
    ];
    check(
      "The agent owns rows, two worktrees, and a schedule before removal",
      footprint.worktrees.length === 2 &&
        footprint.scheduleIds.length === 1 &&
        seededTables.every((table) => footprint.sqlite.some((ref) => ref.startsWith(`${table}.`))),
      footprint,
    );

    const workerTab = await ctx.newPage();
    try {
      await workerTab.goto(url(`/threads/${childThreadId}`));
      await bodyIncludes(workerTab, "Purge worker", 20_000);
      await page.goto(url(`/threads/${childThreadId}`));
      await bodyIncludes(page, "Purge worker", 20_000);
      await navigateClient(page, `/agents/${agentId}`);
      await openSidebarProfileDialog(page, NAME);
      const fromSidebar = await readProfileDialog(page);
      check(
        "The sidebar's profile dialog matches: crew count and Remove agent",
        fromSidebar.crew === "1 thread" && fromSidebar.buttons.includes("Remove agent"),
        fromSidebar,
      );
      await closeDialog(page);
      await openProfileDialog(page, NAME);
      const profile = await readProfileDialog(page);
      check("Crew row counts the one worker thread", profile.crew === "1 thread", profile);
      check(
        "Profile footer offers Remove agent",
        profile.buttons.includes("Remove agent"),
        profile,
      );
      await shot("profile");
      const tabsBefore = await openTabLabels(page);
      check("The agent and its worker are open as tabs", tabsBefore.length >= 2, tabsBefore);

      await removeAgentFromProfile(page, NAME);
      // Long enough for stale effects, socket events, and refetches to surface.
      await Bun.sleep(5_000);
      await shot("removed");
      const residue = await findAgentResidue(h, fx.repoDir, footprint);
      check("Nothing of the agent is left behind", residue.length === 0, residue);
      check(
        "git worktree list is back to its earlier state",
        gitWorktrees(fx.repoDir).join() === worktreesBefore.join(),
        gitWorktrees(fx.repoDir),
      );
      const agents = records(
        getArray(asRecord(await h.apiOk("GET", "/api/workspace"), "workspace"), "threads"),
        "threads",
      );
      check(
        "No thread of the agent remains in the workspace",
        agents.every((thread) => !footprint.threadIds.includes(String(thread.id))),
      );
      const tabs = await openTabLabels(page);
      check(
        "Its tabs closed",
        tabs.every((tab) => !tab.includes(NAME) && !tab.includes("Purge worker")),
        tabs,
      );
      const body = String(await page.eval("document.body.innerText"));
      check("The agent is no longer named anywhere on screen", !body.includes(NAME));
      await workerTab.bringToFront();
      await bodyIncludes(workerTab, "This thread was removed.");
      const stale = [...workerTab.consoleErrors(), ...networkFailuresOf(workerTab)];
      check("A second tab on the removed worker stays quiet", stale.length === 0, stale);
      await removeFromSidebar(ctx);
    } finally {
      await workerTab.close();
    }
  },
};

export const AGENT_REMOVAL_SCENARIOS: ReadonlyArray<Scenario> = [purge];
