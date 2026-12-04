/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { HeaderSlotStore } from "../../../src/components/shell/WorkspaceHeaderContext.tsx";
import {
  measureTabRect,
  sameIndicatorRect,
} from "../../../src/components/shell/WorkspaceTabParts.tsx";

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

describe("measureTabRect", () => {
  const domRect = (left: number, top: number, width: number, height: number): DOMRect =>
    ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;

  test("preserves sub-pixel dimensions and accounts for list scroll and border offsets", () => {
    const list = {
      getBoundingClientRect: () => domRect(289, 11, 634.3, 40),
      clientLeft: 1,
      clientTop: 2,
      scrollLeft: 119,
      scrollTop: 0,
    };
    const tab = {
      getBoundingClientRect: () => domRect(755.6, 15, 101.9, 32),
    };

    const rect = measureTabRect(list, tab);
    expect(rect.x).toBeCloseTo(584.6, 4);
    expect(rect.width).toBeCloseTo(101.9, 4);
    expect(rect.top).toBeCloseTo(2, 4);
    expect(rect.height).toBeCloseTo(32, 4);
  });
});

describe("sameIndicatorRect", () => {
  const base = { x: 2, width: 121.6, top: 4, height: 32 };

  test("ignores sub-pixel noise below the threshold and detects real moves", () => {
    expect(sameIndicatorRect(base, { ...base, width: 121.62 })).toBe(true);
    expect(sameIndicatorRect(base, { ...base, x: 2.2 })).toBe(false);
    expect(sameIndicatorRect(base, null)).toBe(false);
    expect(sameIndicatorRect(null, null)).toBe(true);
  });
});
