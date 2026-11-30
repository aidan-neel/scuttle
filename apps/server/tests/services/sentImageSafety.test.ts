import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { type AgentId, type ProjectId, type ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as AttachmentService from "../../src/services/AttachmentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { insertTurnRow, readThreadById } from "../../src/services/threadStore.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { taggedPng } from "../support/imageBytes.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;
type AppServices = Layer.Success<AppLayer>;

describe("images a message shows", () => {
  let root = "";
  let repo = "";
  let reply = "ok";
  let runtime: ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;

  const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-sent-")));
    repo = makeTempGitRepo(root, "acme");
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: NodePath.join(root, "state.sqlite"),
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: reply,
      usage: { inputTokens: 1, outputTokens: 1 },
    }));
  });

  afterAll(async () => {
    spy.mockRestore();
    await runtime.dispose();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  let agentSetup: Promise<{ agentId: AgentId; threadId: ThreadId; projectId: ProjectId }>;
  const agent = () => {
    agentSetup ??= run(
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const agents = yield* AgentService.AgentService;
        const project = yield* projects.create({ path: repo, name: "acme" });
        const found = (yield* agents.list()).find((entry) => entry.projectId === project.id)!;
        return { agentId: found.id, threadId: found.primaryThreadId, projectId: project.id };
      }),
    );
    return agentSetup;
  };

  const upload = (tag: string) =>
    run(
      Effect.flatMap(AttachmentService.AttachmentService, (svc) =>
        svc.saveUpload({ name: `${tag}.png`, mimeType: "image/png", bytes: taggedPng(tag) }),
      ),
    );

  const discard = (id: string) =>
    run(Effect.flatMap(AttachmentService.AttachmentService, (svc) => svc.deleteUnused(id))).then(
      () => "deleted",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );

  const onDisk = (id: string) => NodeFS.existsSync(NodePath.join(root, "attachments", `${id}.png`));

  const settledReply = async (threadId: ThreadId, marker: string) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      const { turns } = await run(
        Effect.flatMap(ThreadService.ThreadService, (threads) => threads.getDetail(threadId)),
      );
      const turn = turns.find((entry) => entry.userMessage.includes(marker));
      if (turn && turn.status !== "running") return turn.assistantMessage;
      await Bun.sleep(10);
    }
    throw new Error(`The turn for "${marker}" did not settle.`);
  };

  const send = (threadId: ThreadId, prompt: string) =>
    run(
      Effect.flatMap(ThreadService.ThreadService, (threads) =>
        threads.sendTurn(threadId, { prompt }),
      ),
    );

  it("cannot discard an image an agent sent with scuttle_send_image", async () => {
    const { threadId, projectId, agentId } = await agent();
    const shot = NodePath.join(repo, "sent.png");
    NodeFS.writeFileSync(shot, taggedPng("sent"));
    const { deps, db } = await run(
      Effect.gen(function* () {
        return { deps: yield* buildScuttleMcpDeps, db: (yield* Sqlite.SqliteDatabase).db };
      }),
    );
    insertTurnRow(db, 1, {
      id: TurnId.make("turn-sending"),
      threadId,
      userMessage: "Show me",
      assistantMessage: "",
      thinkingText: "",
      status: "running",
      startedAt: new Date().toISOString(),
      modelSelection: readThreadById(db, threadId)!.modelSelection,
      activities: [],
      approvals: [],
    });
    const outcome = await deps.dispatchExtension(
      "scuttle_send_image",
      { path: shot },
      { threadId, projectId, createdAt: Date.now(), lastSeenAt: Date.now() },
    );
    db.query("UPDATE turns SET status = 'completed' WHERE id = 'turn-sending'").run();
    const { id } = db
      .query<{ id: string }, []>("SELECT id FROM attachments WHERE name = 'sent.png'")
      .get()!;

    expect(outcome.handled).toBe(true);
    expect(await discard(id)).toContain("can't be discarded");
    expect(onDisk(id)).toBe(true);
    const claim = await run(
      Effect.flatMap(AgentService.AgentService, (agents) =>
        agents.createIssue(agentId, { title: "Steals it", attachmentIds: [id] }),
      ),
    ).then(
      () => "created",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(claim).toContain("already belongs");
  });

  it("cannot discard an image a reply stored from a local file", async () => {
    const { threadId } = await agent();
    NodeFS.writeFileSync(NodePath.join(repo, "inline.png"), taggedPng("inline"));
    reply = "Here it is ![inline](inline.png)";
    await send(threadId, "reply-inline");
    const message = await settledReply(threadId, "reply-inline");
    const id = /\/api\/attachments\/([0-9a-f-]{36})/.exec(message)![1]!;

    expect(await discard(id)).toContain("can't be discarded");
    expect(onDisk(id)).toBe(true);
  });

  it("keeps a deleted issue's image while a reply still shows it", async () => {
    const { agentId, threadId } = await agent();
    const shown = await upload("shown");
    const unused = await upload("unused");
    const issue = await run(
      Effect.flatMap(AgentService.AgentService, (agents) =>
        agents.createIssue(agentId, { title: "Bug", attachmentIds: [shown.id, unused.id] }),
      ),
    );
    reply = `The report: ![bug](${shown.url})`;
    await send(threadId, "quote-issue-image");
    await settledReply(threadId, "quote-issue-image");

    await run(
      Effect.flatMap(AgentService.AgentService, (agents) => agents.deleteIssue(agentId, issue.id)),
    );

    expect(onDisk(shown.id)).toBe(true);
    expect(onDisk(unused.id)).toBe(false);
  });
});
