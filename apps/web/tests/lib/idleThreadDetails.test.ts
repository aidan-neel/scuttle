import { describe, expect, test } from "bun:test";
import { ApprovalId } from "@scuttle/shared/ids";
import { dropIdleThreadDetails } from "@/lib/idleThreadDetails.ts";
import { createInitialWorkspaceState } from "@/lib/workspaceReducer.ts";
import { createWorkspaceStore } from "@/lib/workspaceStore.ts";
import { makeDetail, makeThread } from "../support/workspaceFixtures.ts";

const IDS = ["a", "b", "c", "d", "e", "f"];

const storeWith = (activeThreadId: string | null) => {
  const store = createWorkspaceStore({
    ...createInitialWorkspaceState(),
    threads: IDS.map((id) =>
      makeThread(
        id,
        id === "b" ? { status: { kind: "needs-input", approvalId: ApprovalId.make("ask") } } : {},
      ),
    ),
    threadDetails: Object.fromEntries(IDS.map((id) => [id, makeDetail(id)])),
  });
  store.dispatch({ kind: "setActiveThread", threadId: activeThreadId });
  return store;
};
const loaded = (store: ReturnType<typeof storeWith>) => Object.keys(store.getState().threadDetails);

describe("dropIdleThreadDetails", () => {
  test("keeps the open thread, the last three used and the ones waiting for an answer", async () => {
    const store = storeWith("a");
    const stop = dropIdleThreadDetails(store, 20);
    expect(loaded(store)).toHaveLength(6);
    await Bun.sleep(40);
    expect(loaded(store).toSorted()).toEqual(["a", "b", "e", "f"]);
    stop();
  });

  test("waits again after every switch", async () => {
    const store = storeWith("a");
    const stop = dropIdleThreadDetails(store, 60);
    await Bun.sleep(40);
    store.dispatch({ kind: "setActiveThread", threadId: "c" });
    await Bun.sleep(40);
    expect(loaded(store)).toHaveLength(6);
    await Bun.sleep(40);
    expect(loaded(store).toSorted()).toEqual(["a", "b", "c", "f"]);
    stop();
  });

  test("does nothing once stopped", async () => {
    const store = storeWith(null);
    dropIdleThreadDetails(store, 10)();
    await Bun.sleep(30);
    expect(loaded(store)).toHaveLength(6);
  });
});
