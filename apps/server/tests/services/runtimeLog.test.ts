import { expect, it, spyOn } from "bun:test";
import { logRuntimeEvent } from "../../src/services/runtimeLog.ts";

const finished = {
  event: "turn.finished",
  threadId: "721e99c5-a240-4497-8ef6-9546d55b0a64",
  turnId: "8791f712-f809-48fe-8c10-22064a7e77cc",
  status: "failed",
  reason: "turn_error",
  durationMs: 37,
} satisfies Parameters<typeof logRuntimeEvent>[0];

it("writes one info line with the event and its metadata", () => {
  using info = spyOn(console, "info").mockImplementation(() => undefined);

  logRuntimeEvent(finished);

  expect(info.mock.calls).toEqual([
    [
      `[scuttle] event=turn.finished threadId=${finished.threadId} turnId=${finished.turnId} status=failed reason=turn_error durationMs=37`,
    ],
  ]);
});

it("rejects extra fields and rejects text passed as an identifier", () => {
  using info = spyOn(console, "info").mockImplementation(() => undefined);
  const withPrompt = { ...finished, prompt: "private text" };
  const withSecret = { ...finished, secret: "private credential" };

  logRuntimeEvent(withPrompt);
  logRuntimeEvent(withSecret);
  logRuntimeEvent({ ...finished, threadId: "thread\nevent=fake secret=private" });

  expect(info).not.toHaveBeenCalled();
});
