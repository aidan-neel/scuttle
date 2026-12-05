import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  type AgentIssue,
  CreateIssueInput,
  MAX_ISSUE_ATTACHMENTS,
  type UpdateIssueInput,
} from "@scuttle/contracts";
import type { AgentId, AgentIssueId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { dispatchAgentResourceMcpTool } from "../../src/mcp/agentResourceMcpTools.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { PNG_BYTES } from "../support/imageBytes.ts";
import { issueImageOps, outcome, recordClaudeTurns, useSharedApp } from "../support/sharedApp.ts";

describe("issue images", () => {
  const app = useSharedApp("scuttle-iimg-");
  const { run } = app;
  const { turns, nextTurn } = recordClaudeTurns();
  const { upload, discard, createIssue, listIssues, imagePath } = issueImageOps(app);

  const makeAgent = () => run(app.newProjectAgent("img")).then(({ agent }) => agent);

  const readIssue = async (agentId: AgentId, id: string): Promise<AgentIssue | undefined> =>
    (await listIssues(agentId)).find((issue) => issue.id === id);

  it("keeps an issue's images when the issue is read back and edited", async () => {
    const agent = await makeAgent();
    const image = await upload();
    const issue = await createIssue(agent.id, { title: "Broken", attachmentIds: [image.id] });
    expect(issue.attachments).toEqual([image]);
    await run(
      Effect.flatMap(AgentService.AgentService, (agents) =>
        agents.updateIssue(agent.id, issue.id, { title: "Renamed", notifyAgent: false }),
      ),
    );
    const reread = await readIssue(agent.id, issue.id);
    expect(reread?.title).toBe("Renamed");
    expect(reread?.attachments).toEqual([image]);
  });

  const updateIssue = (agentId: AgentId, issueId: AgentIssueId, input: UpdateIssueInput) =>
    run(
      Effect.flatMap(AgentService.AgentService, (agents) =>
        agents.updateIssue(agentId, issueId, input),
      ),
    );

  it("attaches pasted images to an existing issue and sends them to its assignee", async () => {
    const agent = await makeAgent();
    const [first, pasted] = [await upload(), await upload("pasted.png")];
    const created = turns.length;
    const issue = await createIssue(agent.id, {
      title: "Needs a screenshot",
      assignee: { kind: "agent", agentId: agent.id },
      attachmentIds: [first.id],
    });
    await nextTurn(created);
    const from = turns.length;
    const updated = await updateIssue(agent.id, issue.id, {
      description: "See the new shot",
      addAttachmentIds: [pasted.id],
    });
    expect(updated.attachments).toEqual([first, pasted]);
    expect(updated.description).toBe("See the new shot");
    expect((await readIssue(agent.id, issue.id))?.attachments).toEqual([first, pasted]);

    const turn = await nextTurn(from);
    expect(turn.prompt).toContain("Attached an image.");
    expect(turn.resolvedAttachments?.map(({ id }) => id)).toEqual([first.id, pasted.id]);
  });

  it("refuses to attach an image another issue shows or past the image limit", async () => {
    const agent = await makeAgent();
    const shared = await upload();
    await createIssue(agent.id, { title: "Owner", attachmentIds: [shared.id] });
    const other = await createIssue(agent.id, { title: "Other" });
    expect(
      await outcome(
        updateIssue(agent.id, other.id, {
          description: "Should not save",
          addAttachmentIds: [shared.id],
          notifyAgent: false,
        }),
      ),
    ).toContain("already belongs");
    expect((await readIssue(agent.id, other.id))?.description).toBe("");

    const full: Array<string> = [];
    for (let n = 0; n < MAX_ISSUE_ATTACHMENTS; n++) full.push((await upload()).id);
    const crowded = await createIssue(agent.id, { title: "Full", attachmentIds: full });
    const extra = await upload();
    expect(
      await outcome(
        updateIssue(agent.id, crowded.id, { addAttachmentIds: [extra.id], notifyAgent: false }),
      ),
    ).toContain(`up to ${MAX_ISSUE_ATTACHMENTS} images`);
    expect((await readIssue(agent.id, other.id))?.attachments).toBeUndefined();
    expect((await readIssue(agent.id, crowded.id))?.attachments).toHaveLength(full.length);
  });

  it("rejects an image that does not exist or already belongs to another issue", async () => {
    const agent = await makeAgent();
    const image = await upload();
    await createIssue(agent.id, { title: "First", attachmentIds: [image.id] });
    expect(
      await outcome(createIssue(agent.id, { title: "Second", attachmentIds: [image.id] })),
    ).toContain("already belongs");
    expect(
      await outcome(
        createIssue(agent.id, { title: "Third", attachmentIds: ["../../../etc/passwd"] }),
      ),
    ).toContain("was not found");
  });

  it("rejects impossible due dates and too many images at the wire boundary", () => {
    const decode = Schema.decodeUnknownSync(CreateIssueInput);
    expect(decode({ title: "t", dueDate: "2028-02-29" }).dueDate).toBe("2028-02-29");
    for (const dueDate of ["2026-02-29", "2026-13-01", "2026-04-31", "11/29/2026", "2026-11-29Z"]) {
      expect(() => decode({ title: "t", dueDate })).toThrow("calendar date");
    }
    const tooMany = Array.from({ length: MAX_ISSUE_ATTACHMENTS + 1 }, () => crypto.randomUUID());
    expect(() => decode({ title: "t", attachmentIds: tooMany })).toThrow();
  });

  it("sends images to the assigned agent and returns a readable path from scuttle_issue_list", async () => {
    const agent = await makeAgent();
    const image = await upload("layout.png");
    const from = turns.length;
    const issue = await createIssue(agent.id, {
      title: "Look at this",
      assignee: { kind: "agent", agentId: agent.id },
      attachmentIds: [image.id],
    });
    const turn = await nextTurn(from);
    expect(turn.resolvedAttachments?.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: image.id, name: "layout.png" },
    ]);
    expect(turn.prompt).toContain(imagePath(image.id));

    const agents = await run(AgentService.AgentService);
    const read = await dispatchAgentResourceMcpTool(
      "scuttle_issue_list",
      { issue: issue.key },
      agent.id,
      agents,
    );
    expect(read).toMatchObject({
      attachmentFiles: [{ id: image.id, name: "layout.png", path: imagePath(image.id) }],
    });
    expect(NodeFS.readFileSync(imagePath(image.id))).toEqual(Buffer.from(PNG_BYTES));
  });

  it.each(["agent", "pr"] as const)(
    "sends images when an issue starts in %s mode",
    async (mode) => {
      const agent = await makeAgent();
      const image = await upload();
      const issue = await createIssue(agent.id, { title: "Start", attachmentIds: [image.id] });
      const from = turns.length;
      await run(
        Effect.flatMap(AgentService.AgentService, (agents) =>
          agents.assignIssue(agent.id, issue.id, { mode }),
        ),
      );
      const turn = await nextTurn(from);
      expect(turn.resolvedAttachments?.map(({ id }) => id)).toEqual([image.id]);
      if (mode === "pr") {
        expect(turn.prompt).toContain(imagePath(image.id));
      } else {
        expect(turn.prompt).toContain(`Resolve this issue: ${issue.key}`);
      }
    },
  );

  it("discards an unused upload but refuses one an issue still shows", async () => {
    const agent = await makeAgent();
    const [draft, kept] = [await upload(), await upload()];
    await createIssue(agent.id, { title: "Keeps image", attachmentIds: [kept.id] });
    await discard(draft.id);
    expect(NodeFS.existsSync(imagePath(draft.id))).toBe(false);
    expect(await outcome(discard(draft.id))).toContain("not found");
    expect(await outcome(discard(kept.id.toUpperCase()))).toContain("belongs to");
    expect(NodeFS.existsSync(imagePath(kept.id))).toBe(true);
  });

  it("removes image files when their issue, agent, or project is deleted", async () => {
    const [issueAgent, removedAgent, projectAgent] = [
      await makeAgent(),
      await makeAgent(),
      await makeAgent(),
    ];
    const images = [await upload(), await upload(), await upload()] as const;
    const issue = await createIssue(issueAgent.id, {
      title: "a",
      attachmentIds: [images[0].id],
    });
    await createIssue(removedAgent.id, { title: "b", attachmentIds: [images[1].id] });
    await createIssue(projectAgent.id, { title: "c", attachmentIds: [images[2].id] });
    await run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const projects = yield* ProjectService.ProjectService;
        yield* agents.deleteIssue(issueAgent.id, issue.id);
        yield* agents.remove(removedAgent.id);
        yield* projects.remove(projectAgent.projectId);
      }),
    );
    expect(images.map((image) => NodeFS.existsSync(imagePath(image.id)))).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("keeps an image that a sent message still shows after its issue is deleted", async () => {
    const agent = await makeAgent();
    const image = await upload();
    const from = turns.length;
    const issue = await createIssue(agent.id, {
      title: "Sent",
      assignee: { kind: "agent", agentId: agent.id },
      attachmentIds: [image.id],
    });
    await nextTurn(from);
    await run(
      Effect.flatMap(AgentService.AgentService, (agents) => agents.deleteIssue(agent.id, issue.id)),
    );
    expect(NodeFS.existsSync(imagePath(image.id))).toBe(true);
  });

  it("leaves no file behind when the upload row cannot be saved", async () => {
    const before = NodeFS.readdirSync(NodePath.join(app.root(), "attachments"));
    const { db } = await run(Sqlite.SqliteDatabase);
    db.run(
      "CREATE TRIGGER reject_upload BEFORE INSERT ON attachments BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );
    try {
      expect(await outcome(upload())).toContain("disk full");
    } finally {
      db.run("DROP TRIGGER reject_upload");
    }
    expect(NodeFS.readdirSync(NodePath.join(app.root(), "attachments"))).toEqual(before);
  });

  it("adds the image column to a database created before issues had images", () => {
    const db = new Database(":memory:");
    try {
      applyScuttleMigrations(db);
      db.run("ALTER TABLE agent_issues DROP COLUMN attachments_json");
      applyScuttleMigrations(db);
      const columns = db
        .query<{ readonly name: string }, []>("SELECT name FROM pragma_table_info('agent_issues')")
        .all();
      expect(columns.map((column) => column.name)).toContain("attachments_json");
    } finally {
      db.close();
    }
  });
});
