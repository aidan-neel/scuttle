import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { PendingApproval, ServerPushEvent, ThreadDetail } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { createWorkspaceController } from "../../src/lib/workspaceController.ts";
import { makeAgent, makeDetail, makeThread, makeTurn } from "../support/workspaceFixtures.ts";

const agent = makeAgent("a-1", "t-agent");
const turnFor = (threadId: string) => makeTurn(threadId, "turn-1", { userMessage: "Pick a port" });

const approvalFor = (
  threadId: string,
  overrides: Partial<PendingApproval> = {},
): PendingApproval => ({
  id: ApprovalId.make("ask-1"),
  threadId: ThreadId.make(threadId),
  turnId: TurnId.make("turn-1"),
  kind: "question",
  title: "Which port?",
  options: [],
  status: "pending",
  createdAt: "2026-11-26T00:00:01.000Z",
  ...overrides,
});

type SocketListener = (event: { readonly data?: string }) => void;

class FakeSocket {
  static readonly OPEN = 1;
  static latest: FakeSocket | undefined;
  readonly readyState = FakeSocket.OPEN;
  private readonly listeners = new Map<string, SocketListener>();

  constructor() {
    FakeSocket.latest = this;
  }

  addEventListener(type: string, listener: SocketListener) {
    this.listeners.set(type, listener);
  }

  open() {
    this.listeners.get("open")?.({});
  }

  push(event: ServerPushEvent) {
    this.listeners.get("message")?.({ data: JSON.stringify(event) });
  }

  send() {}
  close() {}
}

/** Answers the workspace at once and holds every detail request until the test answers it. */
const makeServer = () => {
  const held: Array<{ readonly path: string; readonly answer: (body: unknown) => void }> = [];
  const respond = (url: string): Promise<Response> => {
    const path = new URL(url, "http://scuttle.test").pathname;
    if (path === "/api/workspace")
      return Promise.resolve(
        Response.json({
          projects: [],
          threads: [makeThread("t-1"), makeThread("t-agent")],
          providers: [],
          agents: [agent],
        }),
      );
    return new Promise((resolve) => {
      held.push({ path, answer: (body) => resolve(Response.json(body)) });
    });
  };

  return { held, respond };
};

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};

describe("opening a conversation while events arrive", () => {
  let server: ReturnType<typeof makeServer>;
  let controller: ReturnType<typeof createWorkspaceController>;
  let stop: () => void;

  beforeAll(() => {
    GlobalRegistrator.register({ url: "http://scuttle.test/" });
    Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: FakeSocket });
  });
  afterAll(() => GlobalRegistrator.unregister());

  beforeEach(() => {
    server = makeServer();
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        (input: RequestInfo | URL) =>
          server.respond(input instanceof Request ? input.url : String(input)),
        { preconnect: () => undefined },
      ),
    );
    controller = createWorkspaceController({ kind: "local" });
    stop = controller.start();
  });

  afterEach(() => {
    stop();
    mock.restore();
  });

  const openSocket = async () => {
    await settle();
    FakeSocket.latest!.open();
    await settle();
  };
  const approvalsOn = (threadId: string) =>
    controller.store
      .getState()
      .threadDetails[threadId]?.turns.flatMap((turn) => turn.approvals)
      .map(({ id, kind, status }) => ({ id: String(id), kind, status }));

  const conversations = [
    {
      name: "a thread",
      threadId: "t-1",
      load: () => controller.actions.loadThreadDetail("t-1"),
      body: (detail: ThreadDetail): unknown => detail,
    },
    {
      name: "an agent",
      threadId: "t-agent",
      load: () => controller.actions.loadAgentDetail(agent.id),
      body: (detail: ThreadDetail): unknown => ({
        agent,
        primaryThread: detail,
        memories: [],
        issues: [],
        delegations: [],
        checkIns: [],
      }),
    },
  ];

  for (const { name, threadId, load, body } of conversations)
    for (const kind of ["question", "permission"] as const)
      test(`shows a ${kind} on ${name} asked after the server read the snapshot`, async () => {
        await openSocket();
        const loaded = load();
        await settle();

        FakeSocket.latest!.push({ kind: "turn.upserted", turn: turnFor(threadId) });
        FakeSocket.latest!.push({
          kind: "approval.updated",
          approval: approvalFor(threadId, { kind }),
        });
        server.held[0]!.answer(body(makeDetail(threadId)));
        await loaded;

        expect(approvalsOn(threadId)).toEqual([{ id: "ask-1", kind, status: "pending" }]);
      });

  test("does not ask again when the snapshot already holds the answer", async () => {
    await openSocket();
    const loaded = controller.actions.loadThreadDetail("t-1");
    await settle();

    FakeSocket.latest!.push({ kind: "approval.updated", approval: approvalFor("t-1") });
    const answered = { ...turnFor("t-1"), approvals: [approvalFor("t-1", { status: "resolved" })] };
    server.held[0]!.answer(makeDetail("t-1", [answered]));
    await loaded;

    expect(approvalsOn("t-1")).toEqual([{ id: "ask-1", kind: "question", status: "resolved" }]);
  });

  test("fetches again when the detail was read before the socket opened", async () => {
    await settle();
    const loaded = controller.actions.loadThreadDetail("t-1");
    await settle();
    server.held[0]!.answer(makeDetail("t-1"));
    await loaded;

    await openSocket();
    void controller.actions.loadThreadDetail("t-1");
    await settle();

    expect(server.held.map(({ path }) => path)).toEqual(["/api/threads/t-1", "/api/threads/t-1"]);
  });
});
