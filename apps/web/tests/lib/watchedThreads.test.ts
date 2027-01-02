import { describe, expect, test } from "bun:test";
import type { SubscribeFilter } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { createWatchedThreads } from "../../src/lib/watchedThreads.ts";
import { createInitialWorkspaceState } from "../../src/lib/workspaceReducer.ts";
import { createWorkspaceStore } from "../../src/lib/workspaceStore.ts";
import { makeDetail, makeTurn } from "../support/workspaceFixtures.ts";

const watching = (...ids: string[]): SubscribeFilter => ({
  kind: "watching",
  threadIds: ids.map((id) => ThreadId.make(id)),
});

const setup = () => {
  const store = createWorkspaceStore(createInitialWorkspaceState());
  const sent: SubscribeFilter[] = [];
  const replies: Array<() => void> = [];
  const watched = createWatchedThreads(store);
  watched.connect({
    subscribe: (filter) => {
      sent.push(filter);
      return new Promise((resolve) => replies.push(resolve));
    },
  });

  return { store, sent, replies, watched };
};

describe("watched threads", () => {
  test("nothing streams until a conversation is opened", () => {
    expect(setup().sent).toEqual([watching()]);
  });

  test("a loading thread is ready only once the server has the filter", async () => {
    const { sent, replies, watched } = setup();
    let ready = false;

    const load = watched.load("t-1");
    void load.ready.then(() => {
      ready = true;
    });
    await Promise.resolve();
    expect(sent.at(-1)).toEqual(watching("t-1"));
    expect(ready).toBe(false);

    replies.at(-1)!();
    await load.ready;
    expect(ready).toBe(true);
  });

  test("a loaded thread stays watched, and its own updates send nothing", () => {
    const { store, sent, watched } = setup();
    const load = watched.load("t-1");
    store.dispatch({ kind: "threadDetailLoaded", detail: makeDetail("t-1") });
    load.release();

    const turn = makeTurn("t-1", "turn-1");
    store.dispatch({ kind: "push", event: { kind: "turn.upserted", turn } });

    expect(store.getState().threadDetails["t-1"]?.turns).toHaveLength(1);
    expect(sent).toEqual([watching(), watching("t-1")]);
  });

  test("a load that fails or a dropped detail stops the stream", () => {
    const { store, sent, watched } = setup();
    watched.load("t-1").release();
    expect(sent.at(-1)).toEqual(watching());

    store.dispatch({ kind: "threadDetailLoaded", detail: makeDetail("t-2") });
    expect(sent.at(-1)).toEqual(watching("t-2"));

    store.dispatch({
      kind: "push",
      event: { kind: "thread.deleted", threadId: ThreadId.make("t-2") },
    });
    expect(sent.at(-1)).toEqual(watching());
  });

  test("everything streams while a loading agent's thread is not known", () => {
    const { sent, watched } = setup();

    const load = watched.load(undefined);
    expect(sent.at(-1)).toEqual({ kind: "all" });

    load.release();
    expect(sent.at(-1)).toEqual(watching());
  });
});
