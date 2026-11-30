import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { type AgentIssue, CreateIssueInput, MAX_ISSUE_ATTACHMENTS } from "@scuttle/contracts";
import type { AgentId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { dispatchAgentResourceMcpTool } from "../../src/mcp/agentResourceMcpTools.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as AttachmentService from "../../src/services/AttachmentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

type AppLayer = ReturnType<typeof makeAppLayer>;

describe("issue images", () => {
  let root = "";
  let repoCount = 0;
  let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<AppLayer>, Layer.Error<AppLayer>>;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  const turns: Array<HarnessTurnInput> = [];

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-iimg-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: NodePath.join(root, "state.sqlite"),
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      turns.push(input);
      return { finalText: "ok", usage: { inputTokens: 1, outputTokens: 1 } };
    });
  });

  afterAll(async () => {
    spy.mockRestore();
    await runtime.dispose();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<AppLayer>>) =>
    runtime.runPromise(effect);

  const errorOf = async (promise: Promise<unknown>): Promise<string> =>
    promise.then(
      () => "no error",
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    );

  const makeAgent = () =>
    run(
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const agents = yield* AgentService.AgentService;
        const name = `img${repoCount++}`;
        const project = yield* projects.create({ path: makeTempGitRepo(root, name), name });
        return (yield* agents.list()).find((agent) => agent.projectId === project.id)!;
      }),
    );

  const upload = (name = "shot.png") =>
    run(
      Effect.flatMap(AttachmentService.AttachmentService, (svc) =>
        svc.saveUpload({ name, mimeType: "image/png", bytes: PNG_BYTES }),
      ),
    );

  const discard = (id: string) =>
    run(Effect.flatMap(AttachmentService.AttachmentService, (svc) => svc.deleteUnused(id)));

  const createIssue = (agentId: AgentId, input: typeof CreateIssueInput.Type) =>
    run(Effect.flatMap(AgentService.AgentService, (agents) => agents.createIssue(agentId, input)));

  const readIssue = async (agentId: AgentId, id: string): Promise<AgentIssue | undefined> =>
    (await run(Effect.flatMap(AgentService.AgentService, (a) => a.listIssues(agentId)))).find(
      (issue) => issue.id === id,
    );

  const imagePath = (id: string) => NodePath.join(root, "attachments", `${id}.png`);

  const nextTurn = async (from: number): Promise<HarnessTurnInput> => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const turn = turns[from];
      if (turn) return turn;
      await Bun.sleep(10);
    }
    throw new Error("No agent turn started.");
  };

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

  it("rejects an image that does not exist or already belongs to another issue", async () => {
    const agent = await makeAgent();
    const image = await upload();
    await createIssue(agent.id, { title: "First", attachmentIds: [image.id] });
    expect(
      await errorOf(createIssue(agent.id, { title: "Second", attachmentIds: [image.id] })),
    ).toContain("already belongs");
    expect(
      await errorOf(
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
      expect(turn.prompt).toContain(imagePath(image.id));
    },
  );

  it("discards an unused upload but refuses one an issue still shows", async () => {
    const agent = await makeAgent();
    const [draft, kept] = [await upload(), await upload()];
    await createIssue(agent.id, { title: "Keeps image", attachmentIds: [kept.id] });
    await discard(draft.id);
    expect(NodeFS.existsSync(imagePath(draft.id))).toBe(false);
    expect(await errorOf(discard(draft.id))).toContain("not found");
    expect(await errorOf(discard(kept.id.toUpperCase()))).toContain("belongs to");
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
    const before = NodeFS.readdirSync(NodePath.join(root, "attachments"));
    const { db } = await run(Sqlite.SqliteDatabase);
    db.run(
      "CREATE TRIGGER reject_upload BEFORE INSERT ON attachments BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );
    try {
      expect(await errorOf(upload())).toContain("disk full");
    } finally {
      db.run("DROP TRIGGER reject_upload");
    }
    expect(NodeFS.readdirSync(NodePath.join(root, "attachments"))).toEqual(before);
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
