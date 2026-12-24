import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ServerPushEvent, ThreadTurn } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as AttachmentService from "../../src/services/AttachmentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { insertTurnRow, readThreadById } from "../../src/services/threadStore.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { JPEG_BYTES, PNG_BYTES, WEBP_BYTES } from "../support/imageBytes.ts";
import { removeDir } from "../support/removeDir.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;
type AppServices = Layer.Success<AppLayer>;

const decodeSent = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    mimeType: Schema.String,
    sizeBytes: Schema.Number,
    url: Schema.String,
    caption: Schema.optionalKey(Schema.String),
    markdown: Schema.String,
    note: Schema.String,
  }),
);

describe("scuttle_send_image", () => {
  let root = "";
  let shots = "";
  let repo = "";
  let runtime: ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;
  let setup: Awaited<ReturnType<typeof prepare>>;
  const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);

  const prepare = () =>
    run(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        const { db } = yield* Sqlite.SqliteDatabase;
        const eventBus = yield* EventBus.EventBus;
        const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
          p.create({ path: repo }),
        );
        const agent = (yield* Effect.flatMap(AgentService.AgentService, (a) => a.list())).find(
          (a) => a.projectId === project.id,
        )!;
        return { deps, db, eventBus, projectId: project.id, threadId: agent.primaryThreadId };
      }),
    );

  const send = async (args: Record<string, unknown>) => {
    const outcome = await setup.deps.dispatchExtension("scuttle_send_image", args, {
      threadId: setup.threadId,
      projectId: setup.projectId,
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    });
    if (!outcome.handled) throw new Error("scuttle_send_image was not handled.");
    return decodeSent(outcome.result);
  };

  const startTurn = (seq: number): ThreadTurn => {
    const thread = readThreadById(setup.db, setup.threadId)!;
    const turn: ThreadTurn = {
      id: TurnId.make(`turn-${seq}`),
      threadId: ThreadId.make(setup.threadId),
      userMessage: "Show me",
      assistantMessage: "",
      thinkingText: "",
      status: "running",
      startedAt: new Date().toISOString(),
      modelSelection: thread.modelSelection,
      activities: [],
      approvals: [],
    };
    insertTurnRow(setup.db, seq, turn);
    return turn;
  };

  const readTurn = async (turnId: string) =>
    (
      await run(
        Effect.flatMap(ThreadService.ThreadService, (threads) =>
          threads.getDetail(ThreadId.make(setup.threadId)),
        ),
      )
    ).turns.find((turn) => turn.id === turnId);

  const write = (dir: string, name: string, bytes: Uint8Array | string) => {
    const path = NodePath.join(dir, name);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, bytes);
    return path;
  };

  beforeAll(async () => {
    root = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-media-")),
    );
    shots = NodePath.join(root, "shots");
    NodeFS.mkdirSync(shots);
    repo = makeTempGitRepo(root, "acme");
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: NodePath.join(root, "data"),
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    setup = await prepare();
  });

  beforeEach(() => {
    setup.db.query("DELETE FROM turns WHERE thread_id = ?").run(setup.threadId);
  });

  afterAll(async () => {
    await runtime.dispose();
    removeDir(root);
  });

  it("is listed with the other Scuttle tools", () => {
    expect(SCUTTLE_MCP_TOOL_NAMES).toContain("scuttle_send_image");
  });

  it("sends PNG, JPEG, and WebP files with the type their contents show", async () => {
    startTurn(1);
    const cases = [
      ["shot.png", PNG_BYTES, "image/png"],
      ["photo.jpg", JPEG_BYTES, "image/jpeg"],
      ["page.webp", WEBP_BYTES, "image/webp"],
      ["mislabelled.png", JPEG_BYTES, "image/jpeg"],
    ] as const;
    for (const [name, bytes, mimeType] of cases) {
      const sent = await send({ path: write(shots, name, bytes) });
      expect(sent).toMatchObject({ name, mimeType, sizeBytes: bytes.byteLength });
      expect(sent.url).toBe(`/api/attachments/${sent.id}`);
      expect(sent.markdown).toBe(`![${name.replaceAll("_", "\\_")}](${sent.url})`);
    }
  });

  it("resolves a relative path against the thread's working directory", async () => {
    startTurn(1);
    write(repo, "out/login.png", PNG_BYTES);
    const sent = await send({ path: "out/login.png", name: "Login" });
    expect(sent.name).toBe("Login");
  });

  it("keeps a caption with brackets and newlines as one Markdown image", async () => {
    startTurn(1);
    const sent = await send({
      path: write(shots, "a.png", PNG_BYTES),
      caption: "Before](http://evil.test)\nafter",
    });
    expect(sent.markdown).toBe(`![Before\\](http://evil.test) after](/api/attachments/${sent.id})`);
  });

  it("rejects a text file renamed to .png by its contents", async () => {
    const turn = startTurn(1);
    await expect(send({ path: write(shots, ".env.png", "API_KEY=abc\n") })).rejects.toThrow(
      "is not a PNG, JPEG, GIF, or WebP image",
    );
    expect((await readTurn(turn.id))?.assistantAttachments).toBeUndefined();
  });

  it("rejects an oversized file before reading it", async () => {
    startTurn(1);
    const path = write(shots, "huge.png", PNG_BYTES);
    NodeFS.truncateSync(path, AttachmentService.MAX_ATTACHMENT_BYTES + 1);
    await expect(send({ path })).rejects.toThrow("exceeds the 20 MB image limit");
  });

  // Windows has no FIFOs on disk.
  it.skipIf(process.platform === "win32")("rejects a FIFO", async () => {
    startTurn(1);
    const fifo = NodePath.join(shots, "pipe.png");
    expect(Bun.spawnSync(["mkfifo", fifo]).exitCode).toBe(0);
    await expect(send({ path: fifo })).rejects.toThrow("is not a regular file");
  });

  it("rejects missing files, directories, and null bytes", async () => {
    startTurn(1);
    await expect(send({ path: NodePath.join(shots, "gone.png") })).rejects.toThrow(
      "No file exists",
    );
    await expect(send({ path: shots })).rejects.toThrow("is not a regular file");
    await expect(send({ path: "a\0.png" })).rejects.toThrow("null bytes");
  });

  it("still serves the image after its source file is deleted", async () => {
    startTurn(1);
    const path = write(shots, "temp.png", PNG_BYTES);
    const sent = await send({ path });
    NodeFS.rmSync(path);
    const stored = await run(
      Effect.flatMap(AttachmentService.AttachmentService, (svc) => svc.readAttachment(sent.id)),
    );
    expect(stored.bytes).toEqual(PNG_BYTES);
  });

  it("records each image on the running turn and publishes the turn", async () => {
    const turn = startTurn(1);
    const events: ServerPushEvent[] = [];
    const unsubscribe = setup.eventBus.subscribe((event) => events.push(event));
    const first = await send({ path: write(shots, "1.png", PNG_BYTES), caption: "First" });
    const second = await send({ path: write(shots, "2.jpg", JPEG_BYTES) });
    unsubscribe();
    const expected = [
      {
        id: first.id,
        name: "1.png",
        mimeType: "image/png",
        sizeBytes: PNG_BYTES.byteLength,
        caption: "First",
      },
      {
        id: second.id,
        name: "2.jpg",
        mimeType: "image/jpeg",
        sizeBytes: JPEG_BYTES.byteLength,
      },
    ];
    expect((await readTurn(turn.id))?.assistantAttachments).toEqual(expected);
    const published = events.flatMap((event) =>
      event.kind === "turn.upserted" ? [event.turn.assistantAttachments] : [],
    );
    expect(published.at(-1)).toEqual(expected);
  });

  it("stores the image and says so when no turn is running", async () => {
    const sent = await send({ path: write(shots, "late.png", PNG_BYTES) });
    expect(sent.note).toContain("no turn is running");
  });
});

describe("assistant attachment column", () => {
  it("is added to a database that already has the current schema version", () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.run("ALTER TABLE turns DROP COLUMN assistant_attachments_json");
    applyScuttleMigrations(db);
    const columns = db
      .query<{ readonly name: string }, []>("PRAGMA table_info(turns)")
      .all()
      .map((column) => column.name);
    expect(columns).toContain("assistant_attachments_json");
  });
});
