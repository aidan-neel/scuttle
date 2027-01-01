import { expect, it } from "bun:test";
import { readCaptains } from "../../src/services/captain/captainStore.ts";
import { makeCrewHarness } from "../support/crewHarness.ts";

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
