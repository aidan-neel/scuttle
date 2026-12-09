import { describe, expect, test } from "bun:test";
import { setupComposerHarness } from "../../support/composerHarness.tsx";

const { mountComposer, unmount, readSegments, typeAtEnd, savedDrafts } = setupComposerHarness();

describe("composer draft adoption", () => {
  test("a promoted thread's unsent draft opens in the Bot's composer under the Bot's key", async () => {
    const thread = await mountComposer("thread:t1");
    await typeAtEnd(thread.editor, "half-typed note");
    await unmount();

    const bot = await mountComposer("agent:a1", { adoptDraftKey: "thread:t1" });

    expect(readSegments(bot.editor)).toEqual(["half-typed note"]);
    expect(savedDrafts()).toEqual([{ key: "agent:a1", text: "half-typed note" }]);
  });

  test("leaves the Bot's own draft in place", async () => {
    const bot = await mountComposer("agent:a1");
    await typeAtEnd(bot.editor, "bot draft");
    await unmount();
    const thread = await mountComposer("thread:t1");
    await typeAtEnd(thread.editor, "thread draft");
    await unmount();

    const reopened = await mountComposer("agent:a1", { adoptDraftKey: "thread:t1" });

    expect(readSegments(reopened.editor)).toEqual(["bot draft"]);
  });
});
