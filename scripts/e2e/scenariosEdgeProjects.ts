import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, threadOf, waitForIdle } from "./fixtures.ts";
import { asRecord, optString, records } from "./json.ts";
import { COMPOSER, js, type Scenario, typeInComposer } from "./scenarioKit.ts";

const CHECKOUT = '[aria-label^="Checkout:"]';
const LOCATION = '[aria-label^="Location:"]';
const CODE_INPUT = '[role="dialog"] input[placeholder="SCUT"]';

const nonGitProject: Scenario = {
  id: 29,
  name: "Edge: a non-git folder project degrades to local checkout without Git noise",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const dir = NodePath.join(h.tempRoot, "plain-folder-29");
    NodeFS.mkdirSync(dir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, "notes.txt"), "not a repo\n");
    const project = asRecord(await h.apiOk("POST", "/api/projects", { path: dir }), "project");
    const projectId = String(project.id);
    const name = String(project.name);
    check("Plain folder project is not a Git repo", project.isGitRepo === false, project);
    try {
      await page.goto(ctx.url("/"));
      await page.waitForSelector(COMPOSER, 20_000);
      await page.eval(
        `localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify(fx.model))})`,
      );
      await page.goto(ctx.url("/"));
      await page.waitForSelector('[aria-label^="Project:"]', 20_000);
      if ((await page.text('[aria-label^="Project:"]'))?.includes(name) !== true) {
        await page.click('[aria-label^="Project:"]');
        await page.waitForSelector('[role="menuitemradio"]', 5_000);
        const item = await page.pick('[role="menuitemradio"]', { text: name, exact: true });
        if (item === null) throw new Error(`Project option ${name} not found`);
        await page.click(item);
        await page.waitForGone('[role="menuitemradio"]', 5_000);
      }
      await page.waitFor(
        `document.querySelector('[aria-label^="Project:"]')?.getAttribute("aria-label") === ${js(`Project: ${name}`)}`,
        8_000,
      );
      await Bun.sleep(600);
      const checkout = await page.eval(
        `document.querySelector(${js(CHECKOUT)})?.getAttribute("aria-label") ?? null`,
      );
      check(
        "New-thread page defaults to Local checkout (or hides worktree modes)",
        checkout === null || checkout === "Checkout: Local checkout",
        checkout,
      );
      check(
        "No branch picker is offered for a non-git folder",
        !(await page.exists('[aria-label^="Branch:"]')),
      );
      await ctx.shot("home-non-git");
      await typeInComposer(page, "Non-git thread 29");
      await page.press("Enter");
      await page.waitFor(`location.pathname.startsWith("/threads/")`, 15_000);
      const threadId = String(await page.eval("location.pathname")).slice("/threads/".length);
      const thread = threadOf(await waitForIdle(h, threadId));
      check(
        "Thread runs locally in the folder",
        thread.runtime === "local" &&
          NodeFS.realpathSync(String(thread.cwd)) === NodeFS.realpathSync(dir),
        { runtime: thread.runtime, cwd: thread.cwd },
      );
      await page.waitForSelector(COMPOSER, 15_000);
      await Bun.sleep(1_500);
      const chip = await page.eval(
        `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label") ?? null`,
      );
      check(
        "Thread page hides worktree location controls for a non-git folder",
        chip === null,
        chip,
      );
      await ctx.shot("thread-non-git");

      const status = await h.api("GET", `/api/threads/${threadId}/worktree`);
      const statusBody = asRecord(status.body, "status");
      check(
        "Worktree status degrades to a detached local status",
        status.status === 200 && statusBody.attached === false && statusBody.dirty === false,
        status,
      );
      const delegation = await h.api("POST", `/api/threads/${threadId}/delegations`, {
        title: "Non-git worker 29",
        brief: "report back",
      });
      const childId =
        delegation.status === 201 || delegation.status === 200
          ? optString(asRecord(delegation.body, "delegation"), "childThreadId")
          : undefined;
      check(
        "Delegating from a non-git thread succeeds with a local worker",
        childId !== undefined,
        delegation,
      );
      if (childId !== undefined) {
        const child = threadOf(await waitForIdle(h, childId, 20_000));
        check("Non-git worker runs locally", child.runtime === "local", child.runtime);
      }

      const agent = await createAgent(h, { ...fx, projectId }, "Plain Folder Agent");
      await page.goto(ctx.url(`/agents/${agent.agentId}`));
      await page.waitForSelector(COMPOSER, 20_000);
      await Bun.sleep(1_500);
      const agentChip = await page.eval(
        `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label") ?? null`,
      );
      check("Agent page hides worktree location controls too", agentChip === null, agentChip);
      await ctx.shot("agent-non-git");
    } finally {
      await h.api("DELETE", `/api/projects/${projectId}`);
    }
  },
};

const INVALID_CODES = ["ab", "A", "ABCDEFGHI", "AB-1"] as const;

const typeCode = async (page: Parameters<Scenario["run"]>[0]["page"], text: string) => {
  await page.focus(CODE_INPUT);
  await page.press("a", ["Control"]);
  await page.press("Backspace");
  await page.type(text);
  await Bun.sleep(150);
  const value = await page.eval(`document.querySelector(${js(CODE_INPUT)})?.value ?? ""`);
  const invalid = await page.eval(
    `document.querySelector(${js(CODE_INPUT)})?.getAttribute("aria-invalid") === "true"`,
  );
  const saveDisabled = await page.eval(
    `[...document.querySelectorAll('[role="dialog"] button[type="submit"]')].find((b) => b.textContent.trim() === "Save")?.disabled === true`,
  );
  return { value: String(value), invalid: invalid === true, saveDisabled: saveDisabled === true };
};

const threadCodeValidation: Scenario = {
  id: 31,
  name: "Edge: invalid thread codes are blocked in Project Setup and rejected by the API",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    for (const code of INVALID_CODES) {
      const res = await h.api("PATCH", `/api/projects/${fx.projectId}`, { threadCode: code });
      const error = optString(asRecord(res.body, "error"), "error") ?? "";
      check(
        `API rejects threadCode ${js(code)} with a clear 400`,
        res.status === 400 && /thread code/i.test(error) && error.length < 160,
        { status: res.status, error },
      );
    }
    const projects = records(await h.apiOk("GET", "/api/projects"), "projects");
    check(
      "Rejected codes were not persisted",
      projects.find((p) => p.id === fx.projectId)?.threadCode === undefined,
    );

    await page.goto(ctx.url("/settings/projects"));
    await page.waitFor(
      `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Setup")`,
      20_000,
    );
    const setup = await page.pick("button", { text: "Setup", exact: true });
    if (setup === null) throw new Error("Project Setup button not found");
    await page.click(setup);
    await page.waitForSelector(CODE_INPUT, 5_000);

    const lower = await typeCode(page, "ab");
    check(
      "Lowercase input is normalized to a valid uppercase code",
      lower.value === "AB" && !lower.invalid,
      lower,
    );
    const single = await typeCode(page, "A");
    check(
      "A 1-char code is flagged inline and Save is disabled",
      single.value === "A" && single.invalid && single.saveDisabled,
      single,
    );
    const hint = await page.eval(
      `[...document.querySelectorAll('[role="dialog"] .text-danger')].map((el) => el.textContent).join(" ")`,
    );
    check("Inline error explains the 2–8 character rule", String(hint).includes("2–8"), hint);
    await ctx.shot("thread-code-invalid");
    const long = await typeCode(page, "ABCDEFGHI");
    check("A 9-char code is clamped to 8 characters", long.value === "ABCDEFGH", long);
    const symbols = await typeCode(page, "AB-1");
    check("Symbols are stripped from the code", symbols.value === "AB1", symbols);
    await page.press("Escape");
    await page.waitForGone(CODE_INPUT, 5_000).catch(() => undefined);
    const after = records(await h.apiOk("GET", "/api/projects"), "projects");
    check(
      "Cancelling the dialog persisted nothing",
      after.find((p) => p.id === fx.projectId)?.threadCode === undefined,
    );
  },
};

export const EDGE_PROJECT_SCENARIOS: ReadonlyArray<Scenario> = [
  nonGitProject,
  threadCodeValidation,
];
