import { buildHarnessTurnInput } from "../src/services/turnRunInput.ts";
import { fakeProviderConfig } from "./support/fakeProvider.ts";
import { CdpBrowserEngine } from "../src/services/browser/CdpBrowserEngine.ts";
import { CHROMIUM_TEST_TIMEOUT_MS } from "./support/chromium.ts";
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { join } from "node:path";
import * as C from "@scuttle/contracts";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { makeAppLayer } from "../src/appLayer.ts";
import { handleApiRequest } from "../src/httpRoutes.ts";
import { executeMcpTool } from "../src/mcp/ScuttleMcpServer.ts";
import { sessionToolNames } from "../src/mcp/sessionTools.ts";
import { wrapPromptForThread } from "../src/services/agent/agentContext.ts";
import { CAPTAIN_WAKEUP_PROMPT } from "../src/services/agent/agentDelegationWakeup.ts";
import { readThreadById, updateThreadContextHash } from "../src/services/threadStore.ts";
import { buildScuttleMcpDeps } from "../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../src/providers/claudeAdapter.ts";
import { ProjectService } from "../src/services/ProjectService.ts";
import { ThreadService } from "../src/services/ThreadService.ts";
import { SqliteDatabase } from "../src/persistence/Sqlite.ts";
import { CLAUDE } from "./support/queueHarness.ts";
import { useTempDirs } from "./support/tempDirs.ts";
import { waitUntil } from "./support/wait.ts";

const temp = useTempDirs();
const setup = async () => {
  const { root, repo } = temp.gitRepo("scuttle-captain-");
  const browserEngine = new CdpBrowserEngine();
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      { dataDir: root, dbPath: ":memory:", seedCwdProject: false },
      undefined,
      {
        enableCheckInScheduler: false,
      },
      undefined,
      { browserEngine },
    ),
  );
  const run = runtime.runPromise;
  const projects = await run(ProjectService);
  const project = await run(projects.create({ path: repo }));
  const { db } = await run(SqliteDatabase);
  db.exec("UPDATE provider_configs SET enabled=1 WHERE id='claude'");
  const threads = await run(ThreadService);
  const thread = await run(
    threads.createIdle({
      projectId: project.id,
      runtime: "local",
      branch: "main",
      modelSelection: CLAUDE,
      title: "Main",
    }),
  );
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      return (
        (await run(handleApiRequest(request, new URL(request.url)))) ??
        new Response(null, { status: 404 })
      );
    },
  });
  const api = async (path: string, method = "GET", body?: unknown): Promise<unknown> => {
    const response = await fetch(new URL("/api/" + path, server.url), {
      method,
      ...(body === undefined
        ? {}
        : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    });
    if (!response.ok)
      throw new Error(method + " " + path + " " + response.status + " " + (await response.text()));
    return response.status === 204 ? undefined : response.json();
  };
  const prompts: string[] = [];
  const mock = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
    prompts.push(input.prompt);
    return { interrupted: false };
  });
  const base = "threads/" + thread.id;
  const promote = () => api(base + "/promote-captain", "POST", { name: "Navigator" });
  const deps = await run(buildScuttleMcpDeps);
  const tool = (name: string, args: Record<string, unknown>) =>
    executeMcpTool(
      name,
      args,
      { threadId: thread.id, projectId: project.id, createdAt: 0, lastSeenAt: 0 },
      deps,
    );
  return {
    api,
    base,
    id: thread.id,
    db,
    root,
    repo,
    promote,
    tool,
    prompts,
    async dispose() {
      await server.stop(true);
      await runtime.dispose();
      await browserEngine.dispose();
      mock.mockRestore();
    },
  };
};
const TurnCount = Schema.Struct({ turns: Schema.Array(Schema.Unknown) });
let app: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  app = await setup();
});
afterEach(async () => {
  await app.dispose();
});

it("promotes and demotes a captain, hydrates crew, and restores versioned Drive files", async () => {
  const { api, id, base, promote, tool } = app;
  expect(await promote()).toMatchObject({ name: "Navigator" });
  expect(await api(base + "/captain", "PATCH", { name: "Lead" })).toMatchObject({ name: "Lead" });
  const crew = Schema.decodeUnknownSync(C.Thread)(await api(base + "/side-chat", "POST", {}));
  await api(base + "/crew/" + crew.id, "POST");
  expect(await api(base + "/crew")).toMatchObject([{ id: crew.id, captainThreadId: id }]);
  await api(base + "/quiet-runs", "POST", { source: "test", summary: "Ready" });
  expect(await api(base)).toMatchObject({
    thread: { captain: { name: "Lead" }, captainSummary: { crewCount: 1, digestPreview: "Ready" } },
  });
  expect(await api("captains")).toMatchObject([{ threadId: id, captainSummary: { crewCount: 1 } }]);
  const drive = "drive/captain/" + id;
  expect(await api(base + "/digest")).toMatchObject({ path: "DIGEST.md" });
  expect(await tool("scuttle_drive_list", {})).toContainEqual(
    expect.objectContaining({ path: "CREW.md" }),
  );
  const file = Schema.decodeUnknownSync(C.DriveFileContent)(
    await api(drive + "/file", "PUT", {
      path: "NOTES.md",
      content: "first",
      commitMessage: "first version",
    }),
  );
  await tool("scuttle_drive_write", { path: "NOTES.md", content: "second" });
  const preview = drive + "/revision-file?path=NOTES.md&revisionId=";
  expect(await api(preview + file.revisionId)).toMatchObject({
    content: "first",
    revisionId: file.revisionId,
  });
  await expect(api(preview + "HEAD")).rejects.toThrow("400");
  expect(await api(drive + "/file?path=NOTES.md")).toMatchObject({ content: "second" });
  expect(await api(drive + "/revisions")).toContainEqual(
    expect.objectContaining({ message: "first version", author: "Scuttle Drive" }),
  );
  await api(drive + "/restore", "POST", { revisionId: file.revisionId, path: file.path });
  expect(await tool("scuttle_drive_read", { path: file.path })).toMatchObject({ content: "first" });
  await api(base + "/crew/" + crew.id, "DELETE");
  await api(base + "/captain", "DELETE");
  expect(await api("captains")).toEqual([]);
  expect(await api(base)).toMatchObject({ thread: { id } });
});

const wrapTurn = (userPrompt: string, origin: C.TurnOrigin = "user") =>
  wrapPromptForThread({
    db: app.db,
    thread: { ...readThreadById(app.db, app.id)!, providerSessionId: "session" },
    apiBaseUrl: "http://scuttle.local",
    hasScuttleTools: true,
    userPrompt,
    origin,
  });

it("upgrades an existing sidebar thread to a captain session without an agent", async () => {
  const { db, id, promote } = app;
  db.query(`INSERT INTO turns(id,thread_id,seq,user_message,assistant_message,status,started_at,model_selection_json)
    VALUES ('earlier',?,1,'Hi','Hello','completed','2026-12-01','{}')`).run(id);
  await promote();
  expect(db.query("SELECT id FROM agents WHERE primary_thread_id=?").get(id)).toBeNull();
  await expect(app.api(app.base + "/promote-to-agent", "POST", {})).rejects.toThrow("409");
  const user = wrapTurn("Fix the tabs");
  expect(user.agentId).toBeUndefined();
  expect(user.speaksThroughTools).toBe(true);
  for (const tool of ["scuttle_send_to_user", "scuttle_captain_status", "scuttle_delegate_task"])
    expect(sessionToolNames(user).has(tool)).toBe(true);
  for (const prompt of [user.prompt, user.freshSessionPrompt]) {
    expect(prompt).toContain("You coordinate; workers do the work.");
    expect(prompt).toContain("The user never sees your normal text");
    expect(prompt).toContain("Call `scuttle_send_to_user` first");
  }
  updateThreadContextHash(db, id, user.pendingEffects.contextHash!);
  const wake = wrapTurn(CAPTAIN_WAKEUP_PROMPT, "system");
  expect(wake.prompt).not.toContain("You coordinate; workers do the work.");
  expect(wake.prompt).toContain("Otherwise send nothing.");
  expect(wake.freshSessionPrompt).toContain("Otherwise send nothing.");
  expect(wrapTurn("And the sidebar?").prompt).toContain("Call `scuttle_send_to_user` first");
});

it.each(["demoted", "crew"])(
  "promotes a %s thread to an active lead and respects later demotion",
  async (prior) => {
    const { api, base, db, id, tool } = app;
    if (prior === "demoted") {
      await app.promote();
      await api(base + "/captain", "DELETE");
    } else {
      const owner = Schema.decodeUnknownSync(C.Thread)(await api(base + "/side-chat", "POST", {}));
      const path = "threads/" + owner.id;
      await api(path + "/promote-captain", "POST", { name: "Navigator" });
      await api(path + "/crew/" + id, "POST");
      expect(readThreadById(db, id)?.captainThreadId).toBe(owner.id);
    }
    const { agent } = Schema.decodeUnknownSync(C.PromoteThreadToAgentResult)(
      await api(base + "/promote-to-agent", "POST", { seedFromHistory: false }),
    );
    const status = () => tool("scuttle_captain_status", { status: "Checking tabs" });
    expect(readThreadById(db, id)?.captain?.legacyAgentId).toBe(agent.id);
    expect(readThreadById(db, id)?.captainThreadId).toBeUndefined();
    const active = wrapTurn("Check tabs");
    expect(sessionToolNames(active).has("scuttle_captain_status")).toBe(true);
    expect(active.speaksThroughTools).toBe(true);
    expect(active.prompt).toContain("<scuttle_captain_reminder>");
    expect(await status()).toEqual({ status: "Checking tabs" });
    await api(base + "/captain", "DELETE");
    await api("agents/" + agent.id, "PATCH", { name: "Edited" });
    expect(readThreadById(db, id)?.captain).toBeUndefined();
    const demoted = wrapTurn("Hello");
    expect(sessionToolNames(demoted).has("scuttle_captain_status")).toBe(false);
    expect(demoted.speaksThroughTools).not.toBe(true);
    expect(demoted.prompt).not.toContain("<scuttle_captain_reminder>");
    await expect(status()).rejects.toThrow("Captain not found");
    await app.promote();
    expect(await status()).toEqual({ status: "Checking tabs" });
  },
);

it("sets the sidebar status with the captain tool and posts nothing in chat", async () => {
  const { api, id, base, promote, tool } = app;
  await expect(tool("scuttle_captain_status", { status: "Too early" })).rejects.toThrow();
  await promote();
  const turnsBefore = await api(base);

  expect(await tool("scuttle_captain_status", { status: "Fixing the tabs" })).toEqual({
    status: "Fixing the tabs",
  });
  expect(await api("captains")).toMatchObject([
    { threadId: id, captain: { status: "Fixing the tabs" } },
  ]);
  const turnsAfter = await api(base);
  expect(turnsAfter).toMatchObject({ thread: { captain: { status: "Fixing the tabs" } } });
  expect(Schema.decodeUnknownSync(TurnCount)(turnsAfter)).toEqual(
    Schema.decodeUnknownSync(TurnCount)(turnsBefore),
  );

  await expect(tool("scuttle_captain_status", { status: "x".repeat(81) })).rejects.toThrow("80");
  await expect(tool("scuttle_captain_status", { status: 5 })).rejects.toThrow();
  expect(await tool("scuttle_captain_status", { status: "" })).toEqual({ status: null });
  expect(await api(base)).toMatchObject({ thread: { captain: { status: null } } });
});

it("hydrates bulk changes and archives settled threads", async () => {
  const { api, id, base } = app;
  const folder = Schema.decodeUnknownSync(C.Folder)(await api("folders", "POST", { name: "Work" }));
  await api("folders/" + folder.id, "PATCH", { collapsed: true });
  await api("folders/reorder", "POST", { orderedIds: [folder.id] });
  expect(await api("folders")).toMatchObject([{ name: "Work", collapsed: true }]);
  for (const action of [
    { action: "folder", folderId: folder.id },
    { action: "pin", pinned: true },
    { action: "tag", tag: "todo" },
  ])
    await api("threads/bulk-action", "POST", { threadIds: [id], ...action });
  expect(await api(base)).toMatchObject({
    thread: { folderId: folder.id, tags: ["todo"], pinned: true },
  });
  await api(base + "/organize", "POST", { action: "unpin" });
  expect(await api(base)).toMatchObject({ thread: { pinned: false } });
  await api("folders/" + folder.id, "DELETE");
  expect(await api("folders")).toEqual([]);
  await api("threads/bulk-action", "POST", { action: "settle", threadIds: [id] });
  expect(await api("threads/archive-settled", "POST")).toEqual([id]);
});
const question = {
  kind: "decision",
  title: "Proceed?",
  options: [],
  summaryBullets: [],
  allowFreeText: true,
};
it("counts crew asks and resolves them once", async () => {
  const { api, id, base, promote, tool } = app;
  await promote();
  const crew = Schema.decodeUnknownSync(C.Thread)(await api(base + "/side-chat", "POST", {}));
  await api(base + "/crew/" + crew.id, "POST");
  const ask = Schema.decodeUnknownSync(C.ThreadAsk)(
    await api("threads/" + crew.id + "/asks", "POST", question),
  );
  expect(await api("needs-you/counts")).toMatchObject({
    total: 1,
    asks: 1,
    byCaptainThreadId: { [id]: 1 },
  });
  expect(await api(base + "/asks?includeCrew=true&status=pending")).toEqual([ask]);
  expect(await api("needs-you/asks")).toEqual([ask]);
  await api("asks/" + ask.id + "/resolve", "POST", { action: "answer", freeTextAnswer: "Yes" });
  expect(await api("needs-you/counts")).toMatchObject({ total: 0, asks: 0 });
  expect(await tool("scuttle_ask_user", { ask: question })).toMatchObject({
    threadId: id,
    status: "pending",
  });
});

it("isolates fork checkouts and injects only crew instructions into subagents", async () => {
  const { api, base, id, promote, prompts, repo } = app;
  await promote();
  const side = Schema.decodeUnknownSync(C.Thread)(
    await api(base + "/side-chat", "POST", { title: "Side" }),
  );
  expect(side).toMatchObject({ cwd: repo, splitKind: "side_chat", parentThreadId: id });
  const fork = Schema.decodeUnknownSync(C.Thread)(
    await api(base + "/fork", "POST", { kind: "fork" }),
  );
  expect(fork.cwd).not.toBe(repo);
  expect(fork.worktreePath).toBe(fork.cwd);
  await Bun.write(join(repo, "note.txt"), "work in progress");
  const bundle = await api(base + "/handoff-bundle", "POST");
  await api("threads/" + fork.id + "/handoff-bundle/apply", "POST", bundle);
  expect(await Bun.file(join(fork.cwd, "note.txt")).text()).toBe("work in progress");
  const run = Schema.decodeUnknownSync(C.SubagentRun)(
    await api(base + "/subagents", "POST", {
      mode: "read",
      title: "Inspect",
      prompt: "Check this",
    }),
  );
  await waitUntil(
    async () =>
      Schema.decodeUnknownSync(Schema.Array(C.SubagentRun))(await api(base + "/subagents"))[0]
        ?.status === "completed",
  );
  expect(prompts[0]).toContain("Crew rules");
  expect(prompts[0]).not.toContain("Operating rules");
  expect(await api("threads/" + run.childThreadId)).toMatchObject({
    thread: { splitKind: "subagent", captainThreadId: id },
  });
  await api(base + "/turns", "POST", { prompt: "Check again" });
  await waitUntil(() => prompts.length === 2);
  expect(prompts[1]).toContain("Operating rules");
  expect(prompts[1]).toContain("NOTES.md");
  const detail = Schema.decodeUnknownSync(Schema.Struct({ turns: Schema.Array(C.ThreadTurn) }))(
    await api(base),
  );
  const versions = "turns/" + detail.turns[0]!.id + "/versions";
  await api(versions, "POST", { userMessage: "Revised" });
  expect(await api(versions)).toMatchObject([{ content: "Check again" }, { content: "Revised" }]);
}, 15000);

it("updates and deletes a verdict by file and hash", async () => {
  const { api, base } = app;
  const path = base + "/hunk-verdicts";
  const data = { filePath: "a.ts", contentHash: "abc", verdict: "keep" };
  await api(path, "PUT", data);
  await api(path, "PUT", { ...data, verdict: "reject" });
  expect(await api(path)).toMatchObject([{ ...data, verdict: "reject" }]);
  await api(path + "?filePath=a.ts&contentHash=abc", "DELETE");
  expect(await api(path)).toEqual([]);
});

it("records goal points and requires one budget decision before a swarm can run", async () => {
  const { api, base, promote, tool } = app;
  await promote();
  const goal = Schema.decodeUnknownSync(C.CaptainGoal)(
    await api(base + "/goals", "POST", {
      key: "time",
      title: "Time",
      kind: "metric",
      direction: "lower",
      targetValue: 5,
    }),
  );
  await api("goals/" + goal.id + "/points", "POST", { value: 7 });
  await tool("scuttle_goal_record", { goalId: goal.id, value: 4 });
  expect(await api("goals/" + goal.id)).toMatchObject({
    goal: { status: "achieved" },
    points: [{ value: 7 }, { value: 4 }],
  });
  const plan = {
    pattern: "build",
    title: "Build",
    brief: "Implement",
    plannedWorkers: 4,
    maxBudgetUsd: 10,
    maxTurnsPerWorker: 2,
    models: [],
    goalId: goal.id,
  };
  const swarm = Schema.decodeUnknownSync(C.CaptainSwarm)(await api(base + "/swarms", "POST", plan));
  expect(swarm.status).toBe("proposed");
  expect(await api("needs-you/asks")).toMatchObject([
    { kind: "budget_proposal", id: swarm.proposalAskId },
  ]);
  const path = "swarms/" + swarm.id + "/resolve";
  await expect(
    api(path, "POST", { decision: "approve", overrides: { plannedWorkers: 0 } }),
  ).rejects.toThrow("400");
  const overrides = { plannedWorkers: 2, maxBudgetUsd: 3, maxTurnsPerWorker: 1 };
  app.db.exec(
    "CREATE TRIGGER fail_crew BEFORE INSERT ON threads BEGIN SELECT RAISE(ABORT,'failed'); END",
  );
  await expect(api(path, "POST", { decision: "approve", overrides })).rejects.toThrow("400");
  app.db.exec("DROP TRIGGER fail_crew");
  expect(await api(base + "/swarms")).toEqual([swarm]);
  const result = await api(path, "POST", { decision: "approve", overrides });
  const crew = Schema.decodeUnknownSync(Schema.Array(C.Thread))(await api(base + "/crew"));
  expect(crew).toHaveLength(2);
  const { thread } = Schema.decodeUnknownSync(Schema.Struct({ thread: C.Thread }))(await api(base));
  for (const child of crew)
    expect(child).toMatchObject({
      captainThreadId: app.id,
      cwd: thread.cwd,
      projectId: thread.projectId,
      modelSelection: thread.modelSelection,
    });
  expect(result).toMatchObject({
    swarm: {
      status: "running",
      ...overrides,
      crewThreadIds: expect.arrayContaining(crew.map((child) => child.id)),
    },
    workersToSpawn: 2,
  });
  expect(await api("needs-you/asks")).toEqual([]);
  await expect(api(path, "POST", { decision: "approve" })).rejects.toThrow("No pending proposal");
  expect(await tool("scuttle_swarm_propose", plan)).toMatchObject({ status: "proposed" });
});

it(
  "reads browser error deltas by tab cursor",
  async () => {
    const { tool } = app;
    const tab = Schema.decodeUnknownSync(C.PreviewTab)(
      await tool("scuttle_preview_open", {
        url: "data:text/html,<script>console.error('first')</script>",
      }),
    );
    const first = Schema.decodeUnknownSync(
      Schema.Struct({ cursor: Schema.Int, consoleErrors: Schema.Array(Schema.String) }),
    )(await tool("scuttle_preview_errors", { tabId: tab.id }));
    expect(first.consoleErrors).toContain("first");
    expect(await tool("scuttle_preview_errors", { tabId: tab.id, cursor: first.cursor })).toEqual({
      cursor: first.cursor,
      consoleErrors: [],
      failedRequests: [],
    });
  },
  CHROMIUM_TEST_TIMEOUT_MS,
);

it("includes bounded Drive context on normal and fresh-session prompts for every provider", async () => {
  const { api, promote, base, root, db, tool } = app;
  await promote();
  await tool("scuttle_drive_write", {
    path: "NOTES.md",
    content: "private note" + "x".repeat(20000),
  });
  const crew = Schema.decodeUnknownSync(C.Thread)(await api(base + "/side-chat", "POST", {}));
  await api(base + "/crew/" + crew.id, "POST");
  const detail = Schema.decodeUnknownSync(Schema.Struct({ thread: C.Thread }));
  for (const path of [base, "threads/" + crew.id]) {
    const { thread } = detail(await api(path));
    for (const kind of C.ProviderKind.literals) {
      const providerConfig = fakeProviderConfig(kind, kind, kind);
      const input = buildHarnessTurnInput({
        db,
        dataDir: root,
        thread: {
          ...thread,
          modelSelection: {
            ...thread.modelSelection,
            providerId: providerConfig.id,
            providerKind: kind,
          },
        },
        providerConfig,
        prompt: "Resume",
        providerSessionId: "old",
        extraEnv: undefined,
        launchOptions: { freshSessionPrompt: "Restart" },
      });
      for (const prompt of [input.prompt, input.freshSessionPrompt]) {
        expect(prompt).toContain("Crew rules");
        expect(prompt?.includes("private note")).toBe(path === base);
        expect(prompt?.length).toBeLessThan(14000);
      }
    }
  }
});
