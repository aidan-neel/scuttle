import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import { removeProjectCascade } from "../../src/services/projectRemoval.ts";
import { issueImageOps, outcome, useSharedApp } from "../support/sharedApp.ts";

describe("issue images while references are being checked", () => {
  const app = useSharedApp("scuttle-irace-");
  const { run } = app;
  const { upload, discard, createIssue, listIssues, imagePath } = issueImageOps(app);

  const makeAgent = () => run(app.newProjectAgent("race")).then(({ agent }) => agent);

  const exists = (id: string) => NodeFS.existsSync(imagePath(id));

  it.each(["create", "discard"] as const)(
    "never leaves an issue without its image when a %s starts first against the other",
    async (first) => {
      const agent = await makeAgent();
      const image = await upload();
      const create = () =>
        outcome(createIssue(agent.id, { title: "Racing", attachmentIds: [image.id] }));
      const remove = () => outcome(discard(image.id));
      const [a, b] = await Promise.all(
        first === "create" ? [create(), remove()] : [remove(), create()],
      );
      const [created, discarded] = first === "create" ? [a, b] : [b, a];
      expect([created, discarded].filter((result) => result === "ok")).toHaveLength(1);
      const issues = await listIssues(agent.id);
      expect(issues).toHaveLength(created === "ok" ? 1 : 0);
      expect(exists(image.id)).toBe(created === "ok");
    },
  );

  it("gives an image to only one of two issues created at once", async () => {
    const agent = await makeAgent();
    const image = await upload();
    const results = await Promise.all(
      ["a", "b"].map((title) =>
        outcome(createIssue(agent.id, { title, attachmentIds: [image.id] })),
      ),
    );
    expect(results.filter((result) => result === "ok")).toHaveLength(1);
    expect(results.find((result) => result !== "ok")).toContain("already belongs");
  });

  it("numbers issues created at once without a collision", async () => {
    const agent = await makeAgent();
    const images = [await upload(), await upload()];
    const issues = await Promise.all(
      images.map((image) => createIssue(agent.id, { title: "n", attachmentIds: [image.id] })),
    );
    expect(new Set(issues.map((issue) => issue.key)).size).toBe(2);
  });

  it("reports a missing agent when it is deleted while its issue's images are checked", async () => {
    const agent = await makeAgent();
    const image = await upload();
    const { db } = await run(Sqlite.SqliteDatabase);
    const created = outcome(createIssue(agent.id, { title: "Late", attachmentIds: [image.id] }));
    for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    db.query("DELETE FROM agents WHERE id = ?").run(agent.id);
    expect(await created).toContain(`Agent "${agent.id}" was not found`);
    expect(exists(image.id)).toBe(true);
  });

  it("publishes nothing for an issue whose save can't be committed", async () => {
    const agent = await makeAgent();
    const image = await upload();
    const { db } = await run(Sqlite.SqliteDatabase);
    const bus = await run(EventBus.EventBus);
    const published: Array<string> = [];
    const unsubscribe = bus.subscribe((event) => published.push(event.kind));
    db.run("CREATE TEMP TABLE pin_parent (id TEXT PRIMARY KEY)");
    db.run(
      "CREATE TEMP TABLE pin (parent TEXT REFERENCES pin_parent DEFERRABLE INITIALLY DEFERRED)",
    );
    db.run(
      "CREATE TEMP TRIGGER unsaveable AFTER INSERT ON main.agent_issues BEGIN INSERT INTO pin VALUES ('none'); END",
    );
    try {
      const created = outcome(createIssue(agent.id, { title: "Lost", attachmentIds: [image.id] }));
      expect(await created).toContain("FOREIGN KEY");
    } finally {
      unsubscribe();
      db.run("DROP TRIGGER temp.unsaveable");
    }
    expect(published.filter((kind) => kind.startsWith("agent.issue."))).toEqual([]);
    expect(await listIssues(agent.id)).toEqual([]);
  });

  it("deletes the images of every agent when a project is removed, except ones still shown", async () => {
    const [agent, other] = [await makeAgent(), await makeAgent()];
    const second = await run(
      Effect.flatMap(AgentService.AgentService, (agents) =>
        agents.create({ projectId: agent.projectId, name: "second" }),
      ),
    );
    const images = [await upload(), await upload(), await upload()] as const;
    await createIssue(agent.id, { title: "a", attachmentIds: [images[0].id] });
    await createIssue(second.id, { title: "b", attachmentIds: [images[1].id, images[2].id] });
    await createIssue(other.id, {
      title: "elsewhere",
      description: `![shot](/api/attachments/${images[2].id})`,
    });
    await run(removeProjectCascade(agent.projectId));
    expect(images.map((image) => exists(image.id))).toEqual([false, false, true]);
  });
});
