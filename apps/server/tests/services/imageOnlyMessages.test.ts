import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { CreateThreadInput, EditQueuedTurnInput, SendTurnInput } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const IMAGE = { name: "image.png", mimeType: "image/png" };

describe("messages with attachments and no text", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  it("are accepted only when they carry an attachment", () => {
    const thread = {
      projectId: crew.project.id,
      runtime: "local",
      branch: "main",
      modelSelection: { providerId: "claude", providerKind: "claude", model: "m" },
    };
    for (const [schema, rest] of [
      [SendTurnInput, {}],
      [EditQueuedTurnInput, {}],
      [CreateThreadInput, thread],
    ] as const) {
      const accepts = Schema.is(schema);
      expect(accepts({ ...rest, prompt: "", attachments: [IMAGE] })).toBe(true);
      expect(accepts({ ...rest, prompt: "hi" })).toBe(true);
      expect(accepts({ ...rest, prompt: "" })).toBe(false);
      expect(accepts({ ...rest, prompt: "", attachments: [] })).toBe(false);
    }
  });

  it("store an empty message and never send the provider an empty prompt, queued or not", async () => {
    const runTurn = spyOn(getHarnessAdapter("claude"), "runTurn");
    const worker = await crew.delegate("busy");
    const threadId = ThreadId.make(worker.childThreadId);
    const input = { prompt: "", attachments: [IMAGE] };
    const queued = await crew.run(crew.threads.dispatchTurn(threadId, { ...input, mode: "queue" }));
    expect(queued.kind).toBe("queued");
    crew.finish("busy");
    const turns = async () => (await crew.run(crew.threads.getDetail(threadId))).turns;
    await until(async () => (await turns()).filter((t) => t.status === "completed").length === 2);
    expect((await turns())[1]).toMatchObject({
      userMessage: "",
      attachments: [IMAGE],
    });
    expect(runTurn.mock.calls.at(-1)?.[0].prompt).toContain("This message has no text");
  });
});
