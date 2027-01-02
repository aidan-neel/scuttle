import { expect, it } from "bun:test";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { CaptainService } from "../../src/services/captain/CaptainService.ts";
import { readCaptains } from "../../src/services/captain/captainStore.ts";
import { makeCrewHarness } from "../support/crewHarness.ts";

it.each([29, 30])(
  "keeps a demoted v%i lead with prior turns demoted through edits",
  async (version) => {
    const crew = await makeCrewHarness({}, { projectKind: "plain-folder" });
    const { agent, agents, db, run } = crew;
    try {
      db.query("DELETE FROM thread_captains WHERE thread_id=?").run(agent.primaryThreadId);
      db.query(`INSERT INTO turns(id,thread_id,seq,user_message,assistant_message,status,started_at,model_selection_json)
      VALUES ('earlier',?,1,'Hi','Hello','completed','2000-01-01','{}')`).run(
        agent.primaryThreadId,
      );
      if (version === 29) db.exec("ALTER TABLE thread_captains DROP COLUMN status");
      db.exec(`PRAGMA user_version=${version}`);
      applyScuttleMigrations(db);
      expect(readCaptains(db, agent.primaryThreadId)).toEqual([]);
      await run(agents.update(agent.id, { name: "Edited" }));
      expect(readCaptains(db, agent.primaryThreadId)).toEqual([]);
    } finally {
      await crew.dispose();
    }
  },
);

it("restores a demoted captain through agent promotion without replacing or reseeding its agent", async () => {
  const crew = await makeCrewHarness({}, { projectKind: "plain-folder" });
  const { agent, agents, db, run, captain, mcp } = crew;
  const id = agent.primaryThreadId;
  try {
    const captains = await run(CaptainService);
    await run(agents.writeScratchpad(agent.id, { content: "Keep this" }));
    db.query("UPDATE threads SET active_summary=? WHERE id=?").run("Earlier work", id);
    await run(captains.demoteThread(id));
    expect(readCaptains(db, id)).toEqual([]);
    const rows = () => db.query("SELECT id FROM agents WHERE primary_thread_id=?").all(id);
    expect(rows()).toEqual([{ id: agent.id }]);

    const restored = await run(agents.promoteThread(id, { name: "Navigator" }));
    expect(restored).toMatchObject({
      agent: {
        id: agent.id,
        name: "Navigator",
        purpose: agent.purpose,
        createdAt: agent.createdAt,
      },
      seedSource: "none",
      seededMemories: [],
    });
    expect(rows()).toEqual([{ id: agent.id }]);
    expect((await run(agents.readScratchpad(agent.id))).content).toBe("Keep this");
    expect(readCaptains(db, id)[0]?.captain).toMatchObject({
      legacyAgentId: agent.id,
      name: "Navigator",
    });
    const status = { status: "Checking tabs" };
    expect(await executeMcpTool("scuttle_captain_status", status, captain, mcp)).toEqual(status);
    await expect(run(agents.promoteThread(id, {}))).rejects.toThrow("already");
  } finally {
    await crew.dispose();
  }
});

it("keeps the Captain and its crew in sync through the agent lifecycle", async () => {
  const crew = await makeCrewHarness({}, { projectKind: "plain-folder" });
  const { agents, db, run, eventBus, project } = crew;
  const changes: string[] = [];
  const unsubscribe = eventBus.subscribe((event) => {
    if (event.kind === "thread.captain.changed") changes.push(event.threadId);
  });
  try {
    const description = "a".repeat(139) + "🚀";
    const agent = await run(
      agents.create({
        projectId: project.id,
        name: "Navigator",
        purpose: description + " extra",
        checkInIntervalMinutes: 30,
      }),
    );
    const id = agent.primaryThreadId;
    const captain = () => readCaptains(db, id)[0];
    expect(changes.splice(0)).toEqual([id]);
    expect(captain()?.captain).toMatchObject({
      legacyAgentId: agent.id,
      name: "Navigator",
      avatar: { kind: "preset", ...agent.avatar },
      description,
      defaultModelStack: agent.modelStack,
      checkInIntervalMinutes: 30,
      pinned: false,
    });

    db.query("UPDATE thread_captains SET alias='nav' WHERE thread_id=?").run(id);
    const modelStack = { small: crew.agent.modelSelection };
    await run(
      agents.update(agent.id, {
        name: "Scout",
        avatar: { shape: "orb", color: "blue" },
        purpose: "Explore",
        modelStack,
        checkInIntervalMinutes: null,
        pinned: true,
      }),
    );
    expect(changes.splice(0)).toEqual([id]);
    expect(captain()?.captain).toMatchObject({
      legacyAgentId: agent.id,
      name: "Scout",
      avatar: { kind: "preset", shape: "orb", color: "blue" },
      description: "Explore",
      alias: "nav",
      defaultModelStack: modelStack,
      checkInIntervalMinutes: null,
      pinned: true,
    });

    const worker = await run(
      agents.delegateTask(agent.id, {
        role: "small",
        kind: "task",
        title: "Survey",
        brief: "Survey the project.",
        runtime: "local",
      }),
    );
    expect(changes.splice(0)).toEqual([id]);
    expect((await run(crew.threads.getDetail(worker.childThreadId))).thread.captainThreadId).toBe(
      id,
    );
    expect(captain()?.captainSummary.crewCount).toBe(1);

    await run(agents.remove(agent.id));
    expect(changes).toEqual([id]);
    expect(captain()).toBeUndefined();
    expect(db.query("SELECT id FROM threads WHERE captain_thread_id=?").all(id)).toEqual([]);
    expect(readCaptains(db, crew.agent.primaryThreadId)).toHaveLength(1);
  } finally {
    unsubscribe();
    await crew.dispose();
  }
});
