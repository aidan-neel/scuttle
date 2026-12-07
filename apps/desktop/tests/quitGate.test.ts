import { describe, expect, it } from "bun:test";
import { createQuitGate } from "../src/bun/quitGate.ts";

const beforeQuitEvent = () => ({ response: undefined as { readonly allow: boolean } | undefined });

describe("createQuitGate", () => {
  it("vetoes the first quit, drains once, then quits again after cleanup finishes", async () => {
    const calls: string[] = [];
    let finishCleanUp = () => {};
    const gate = createQuitGate({
      cleanUp: () => {
        calls.push("cleanUp");
        return new Promise<void>((resolve) => {
          finishCleanUp = resolve;
        });
      },
      quit: () => calls.push("quit"),
      onFirstQuitRequest: () => calls.push("first"),
    });
    const first = beforeQuitEvent();
    const second = beforeQuitEvent();

    gate.onBeforeQuit(first);
    gate.onBeforeQuit(second);

    expect(first.response).toEqual({ allow: false });
    expect(second.response).toEqual({ allow: false });
    expect(calls).toEqual(["first", "cleanUp"]);

    finishCleanUp();
    await gate.drain();
    await Bun.sleep(0);
    const final = beforeQuitEvent();
    gate.onBeforeQuit(final);

    expect(calls).toEqual(["first", "cleanUp", "quit"]);
    expect(final.response).toBeUndefined();
  });

  it("allows the updater's quit when the updater drained the app first", async () => {
    let quits = 0;
    const gate = createQuitGate({ cleanUp: async () => {}, quit: () => (quits += 1) });

    await gate.drain();
    const event = beforeQuitEvent();
    gate.onBeforeQuit(event);

    expect(event.response).toBeUndefined();
    expect(quits).toBe(0);
  });

  it("quits after the timeout when cleanup hangs or fails", async () => {
    const errors: unknown[] = [];
    let quits = 0;
    const hanging = createQuitGate({
      cleanUp: () => new Promise<void>(() => {}),
      quit: () => (quits += 1),
      onCleanUpError: (error) => errors.push(error),
      timeoutMs: 20,
    });
    const failing = createQuitGate({
      cleanUp: () => Promise.reject(new Error("backend stop failed")),
      quit: () => (quits += 1),
      onCleanUpError: (error) => errors.push(error),
    });

    hanging.onBeforeQuit(beforeQuitEvent());
    failing.onBeforeQuit(beforeQuitEvent());
    await Promise.all([hanging.drain(), failing.drain()]);
    await Bun.sleep(0);

    expect(quits).toBe(2);
    expect(errors.map((error) => String(error))).toEqual([
      "Error: backend stop failed",
      "Error: Desktop cleanup took longer than 20ms.",
    ]);
  });
});
