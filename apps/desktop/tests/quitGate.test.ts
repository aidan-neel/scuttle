import { describe, expect, it } from "bun:test";
import { createQuitGate } from "../src/bun/quitGate.ts";

const beforeQuitEvent = (): { response: { readonly allow: boolean } | undefined } => ({
  response: undefined,
});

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

  it("lets an update apply quit the app without running the full cleanup", async () => {
    const calls: string[] = [];
    const gate = createQuitGate({
      cleanUp: async () => {
        calls.push("cleanUp");
      },
      quit: () => calls.push("quit"),
    });
    const updaterApproval = beforeQuitEvent();

    await gate.runUpdate({
      prepare: async () => {
        calls.push("prepare");
      },
      apply: async () => {
        gate.onBeforeQuit(updaterApproval);
        calls.push("apply");
      },
      restore: async () => {
        calls.push("restore");
      },
    });

    expect(updaterApproval.response).toBeUndefined();
    expect(calls).toEqual(["prepare", "apply"]);
  });

  it("restores the backend when an update fails and then honours a quit asked for meanwhile", async () => {
    const calls: string[] = [];
    let finishPrepare = () => {};
    const gate = createQuitGate({
      cleanUp: async () => {
        calls.push("cleanUp");
      },
      quit: () => calls.push("quit"),
    });

    const updating = gate.runUpdate({
      prepare: () => new Promise<void>((resolve) => (finishPrepare = resolve)),
      apply: () => Promise.reject(new Error("update package is damaged")),
      restore: async () => {
        calls.push("restore");
      },
    });
    const userQuit = beforeQuitEvent();
    gate.onBeforeQuit(userQuit);
    gate.requestQuit();

    expect(userQuit.response).toEqual({ allow: false });
    expect(calls).toEqual([]);

    finishPrepare();
    expect(updating).rejects.toThrow("update package is damaged");
    await updating.catch(() => {});
    await gate.drain();
    await Bun.sleep(0);

    expect(calls).toEqual(["restore", "cleanUp", "quit"]);
  });

  it("refuses to start an update once the app is quitting", () => {
    const gate = createQuitGate({ cleanUp: async () => {}, quit: () => {} });
    gate.requestQuit();

    expect(
      gate.runUpdate({ prepare: async () => {}, apply: async () => {}, restore: async () => {} }),
    ).rejects.toThrow("already quitting");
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
