/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { HeaderSlotStore } from "../../../src/components/shell/WorkspaceHeaderContext.tsx";

describe("HeaderSlotStore", () => {
  test("hands slot ownership to the newest mounted actions owner without overlap", () => {
    const store = new HeaderSlotStore();
    const slot = {} as HTMLDivElement;
    store.setSlot(slot);

    const releaseFirst = store.registerOwner("owner-1");
    expect(store.getSnapshot()).toEqual({ slot, activeOwner: "owner-1" });

    const releaseSecond = store.registerOwner("owner-2");
    expect(store.getSnapshot()).toEqual({ slot, activeOwner: "owner-2" });

    releaseFirst();
    expect(store.getSnapshot()).toEqual({ slot, activeOwner: "owner-2" });

    releaseSecond();
    expect(store.getSnapshot()).toEqual({ slot, activeOwner: null });
  });

  test("falls back to the previous owner if a newer owner unmounts first", () => {
    const store = new HeaderSlotStore();
    const releaseFirst = store.registerOwner("owner-1");
    const releaseSecond = store.registerOwner("owner-2");

    releaseSecond();
    expect(store.getSnapshot().activeOwner).toBe("owner-1");

    releaseFirst();
    expect(store.getSnapshot().activeOwner).toBeNull();
  });

  test("notifies subscribers only when slot or active owner actually changes", () => {
    const store = new HeaderSlotStore();
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    const slot = {} as HTMLDivElement;

    store.setSlot(slot);
    store.setSlot(slot);
    expect(calls).toBe(1);

    const releaseFirst = store.registerOwner("owner-1");
    const releaseSecond = store.registerOwner("owner-2");
    expect(calls).toBe(3);

    releaseFirst();
    expect(calls).toBe(3);

    releaseSecond();
    expect(calls).toBe(4);
    unsubscribe();
  });
});
