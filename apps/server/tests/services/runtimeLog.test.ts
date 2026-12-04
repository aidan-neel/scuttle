import { afterEach, expect, it, setSystemTime, spyOn } from "bun:test";
import { logRuntimeEvent } from "../../src/services/runtimeLog.ts";

const finished = {
  event: "turn.finished",
  threadId: "721e99c5-a240-4497-8ef6-9546d55b0a64",
  turnId: "8791f712-f809-48fe-8c10-22064a7e77cc",
  status: "failed",
  reason: "turn_error",
  durationMs: 37,
} satisfies Parameters<typeof logRuntimeEvent>[0];

afterEach(() => {
  setSystemTime();
});

it("writes one info line with an ISO timestamp, the event, and its metadata", () => {
  using info = spyOn(console, "info").mockImplementation(() => undefined);
  setSystemTime(new Date("2026-12-04T08:00:14.123Z"));

  logRuntimeEvent(finished);

  expect(info.mock.calls).toEqual([
    [
      `2026-12-04T08:00:14.123Z [scuttle] event=turn.finished threadId=${finished.threadId} turnId=${finished.turnId} status=failed reason=turn_error durationMs=37`,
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
