import { describe, expect, test } from "bun:test";
import type { SendTurnResult, Thread } from "@scuttle/contracts";
import { optimismFor, withOptimism } from "@/lib/optimisticStore.ts";
import {
  organizePatch,
  sendTurnWithOptimism,
  writeThreadOptimistic,
} from "@/lib/workspaceLoaders.ts";
import { createInitialWorkspaceState } from "@/lib/workspaceReducer.ts";
import { createWorkspaceStore } from "@/lib/workspaceStore.ts";
import { makeDetail, makeThread } from "../support/workspaceFixtures.ts";

const LATER = "2026-11-27T00:00:00.000Z";

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
};

const setup = () => {
  const store = withOptimism(
    createWorkspaceStore({
      ...createInitialWorkspaceState(),
      loading: false,
      threads: [makeThread("t1")],
      threadDetails: { t1: makeDetail("t1") },
    }),
  );
  const serverPush = (thread: Thread) =>
    store.dispatch({ kind: "push", event: { kind: "thread.upserted", thread } });
  const shown = () => store.getState().threads.find((thread) => thread.id === "t1");
  return { store, serverPush, shown };
};

describe("optimistic thread writes", () => {
  test("a failed rename falls back to the title the server pushed meanwhile, not the old snapshot", async () => {
    const { store, serverPush, shown } = setup();
    const request = deferred<Thread>();
    const pending = writeThreadOptimistic({
      store,
      threadId: "t1",
      patch: { title: "Mine" },
      run: () => request.promise,
    });
    expect(shown()?.title).toBe("Mine");

    serverPush(makeThread("t1", { title: "Theirs", branch: "feat/x", updatedAt: LATER }));
    expect(shown()).toMatchObject({ title: "Mine", branch: "feat/x" });

    request.reject(new Error("offline"));
    await expect(pending).rejects.toThrow("offline");
    expect(shown()).toMatchObject({ title: "Theirs", branch: "feat/x" });
  });

  test("an older server copy arriving mid-write never hides the pending edit", async () => {
    const { store, shown } = setup();
    const request = deferred<Thread>();
    const pending = writeThreadOptimistic({
      store,
      threadId: "t1",
      patch: organizePatch({ action: "pin" }),
      run: () => request.promise,
    });
    store.dispatch({
      kind: "loaded",
      projects: [],
      threads: [makeThread("t1")],
      providers: [],
      agents: [],
    });

    expect(shown()?.pinnedAt).toBeDefined();

    request.resolve(makeThread("t1", { pinnedAt: LATER, updatedAt: LATER }));
    await pending;
  });

  test("toggles made while a request is in flight coalesce into one follow-up", async () => {
    const { store, shown } = setup();
    const sent: Array<string | undefined> = [];
    const first = deferred<Thread>();
    const toggle = (action: "pin" | "unpin") =>
      writeThreadOptimistic({
        store,
        threadId: "t1",
        patch: organizePatch({ action }),
        run: () => {
          sent.push(action);
          return sent.length === 1 ? first.promise : Promise.resolve(makeThread("t1"));
        },
      });

    const pinned = toggle("pin");
    void toggle("unpin");
    void toggle("pin");
    const unpinned = toggle("unpin");
    expect(sent).toEqual(["pin"]);
    expect(shown()?.pinnedAt).toBeUndefined();

    first.resolve(makeThread("t1", { pinnedAt: LATER, updatedAt: LATER }));
    await pinned;
    await unpinned;
    expect(sent).toEqual(["pin", "unpin"]);
  });

  test("sending a turn shows the thread running at once and rolls back if the send fails", async () => {
    const { store, shown } = setup();
    const send = deferred<SendTurnResult>();
    const pending = sendTurnWithOptimism({
      store,
      threadId: "t1",
      input: { prompt: "go" },
      dispatchPush: (event) => store.dispatch({ kind: "push", event }),
      applyResult: () => undefined,
      send: () => send.promise,
    });
    expect(shown()?.status.kind).toBe("running");

    send.reject(new Error("offline"));
    await expect(pending).rejects.toThrow("offline");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shown()?.status.kind).toBe("idle");
  });

  test("a null ack never overwrites a newer server status push", async () => {
    const { store, serverPush, shown } = setup();
    const request = deferred<Thread | null>();
    const pending = writeThreadOptimistic({
      store,
      threadId: "t1",
      patch: { status: { kind: "running", startedAt: LATER, phase: "thinking" } },
      run: () => request.promise,
      lane: "send:null-ack",
    });
    expect(shown()?.status.kind).toBe("running");

    serverPush(makeThread("t1", { status: { kind: "error", message: "boom" }, updatedAt: LATER }));
    request.resolve(null);
    await pending;
    expect(shown()?.status.kind).toBe("error");
    expect(optimismFor(store).threads.isEmpty()).toBe(true);
  });

  test("reverting a queued write back to the in-flight value settles every waiter and cleans up", async () => {
    const { store, shown } = setup();
    const first = deferred<Thread>();
    const write = (title: string) =>
      writeThreadOptimistic({
        store,
        threadId: "t1",
        patch: { title },
        run: () => first.promise,
      });

    const p1 = write("B");
    const p2 = write("C");
    const p3 = write("B");
    expect(shown()?.title).toBe("B");

    first.resolve(makeThread("t1", { title: "B", updatedAt: LATER }));
    await Promise.all([p1, p2, p3]);
    expect(shown()?.title).toBe("B");
    expect(optimismFor(store).threads.isEmpty()).toBe(true);
  });
});

describe("optimistic thread removal", () => {
  test("hides the thread at once and restores its newest server copy when the delete fails", async () => {
    const { store, serverPush, shown } = setup();
    const request = deferred<void>();
    const current = shown();
    if (current === undefined) throw new Error("missing thread");
    const removing = optimismFor(store).threads.remove(current, () => request.promise);
    expect(shown()).toBeUndefined();

    serverPush(makeThread("t1", { title: "Renamed elsewhere", updatedAt: LATER }));
    expect(shown()).toBeUndefined();

    request.reject(new Error("forbidden"));
    await expect(removing).rejects.toThrow("forbidden");
    expect(shown()?.title).toBe("Renamed elsewhere");
  });

  test("a server delete wins even when the client's own delete then fails", async () => {
    const { store, shown } = setup();
    const request = deferred<void>();
    const current = shown();
    if (current === undefined) throw new Error("missing thread");
    const removing = optimismFor(store).threads.remove(current, () => request.promise);

    store.dispatch({ kind: "push", event: { kind: "thread.deleted", threadId: current.id } });
    request.reject(new Error("already gone"));
    await expect(removing).rejects.toThrow("already gone");
    expect(shown()).toBeUndefined();
  });
});
