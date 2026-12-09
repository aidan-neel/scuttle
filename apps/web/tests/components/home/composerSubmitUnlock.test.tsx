/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { setupComposerHarness } from "../../support/composerHarness.tsx";

const harness = setupComposerHarness();

describe("composer send", () => {
  test("clears and unlocks at once, so a second message sends while the first is in flight", async () => {
    const inFlight = new Promise<void>(() => {});
    const { container, editor, submitted } = await harness.mountComposer("thread:t1", {
      onSubmit: () => inFlight,
    });

    await harness.typeAtEnd(editor, "first");
    await harness.send(container);
    expect(harness.readSegments(editor)).toEqual([]);

    await harness.typeAtEnd(editor, "second");
    await harness.send(container);

    expect(submitted.map((payload) => payload.prompt)).toEqual(["first", "second"]);
  });

  test("puts a failed message back while the composer is still empty", async () => {
    let fail = () => {};
    const { container, editor } = await harness.mountComposer("thread:t1", {
      onSubmit: () =>
        new Promise((resolve) => {
          fail = () => resolve({ kind: "failed" });
        }),
    });

    await harness.typeAtEnd(editor, "lost in transit");
    await harness.send(container);
    expect(harness.readSegments(editor)).toEqual([]);

    fail();
    await harness.settle();
    expect(harness.readSegments(editor)).toEqual(["lost in transit"]);
  });
});
