import { describe, expect, test } from "bun:test";
import type { VoiceSession, VoiceSessionInput } from "@/speech/voiceSession.ts";
import { createTestVoiceController, fakeSpeechApi } from "../support/voiceFixtures.ts";

const TARGET = "composer";

function harness() {
  const opens: ReturnType<typeof Promise.withResolvers<void>>[] = [];
  const inputs: VoiceSessionInput[] = [];
  const finishes: ReturnType<typeof Promise.withResolvers<string>>[] = [];
  const inserted: string[] = [];
  let canceled = 0;
  let submitted = 0;
  const session = (): VoiceSession => ({
    finish: () => {
      const finish = Promise.withResolvers<string>();
      finishes.push(finish);
      return finish.promise;
    },
    cancel: () => {
      canceled += 1;
    },
    switchMicrophone: async () => undefined,
  });
  const controller = createTestVoiceController({
    speechApi: async () => fakeSpeechApi(),
    startSession: async (input) => {
      const open = Promise.withResolvers<void>();
      opens.push(open);
      inputs.push(input);
      await open.promise;
      return session();
    },
  });
  controller.registerTarget({
    id: TARGET,
    root: () => null,
    insert: (text) => inserted.push(text),
    submit: () => {
      submitted += 1;
    },
  });

  const prepare = async () => {
    const expected = opens.length + 1;
    const starting = controller.start("inline", TARGET);
    while (opens.length < expected) await Bun.sleep(0);
    return { starting };
  };
  const record = async () => {
    const { starting } = await prepare();
    opens.at(-1)?.resolve();
    await starting;
  };
  return {
    controller,
    opens,
    inputs,
    finishes,
    inserted,
    prepare,
    record,
    canceled: () => canceled,
    submitted: () => submitted,
    phase: () => controller.getSnapshot().phase,
  };
}

describe("ending dictation before the microphone opens", () => {
  test("Done cancels quietly and releases the microphone once it opens", async () => {
    const { controller, prepare, opens, canceled, phase, finishes } = harness();
    const { starting } = await prepare();

    await controller.stop();
    opens[0]?.resolve();
    await starting;

    expect(phase().kind).toBe("idle");
    expect(canceled()).toBe(1);
    expect(finishes).toHaveLength(0);
  });

  test("a second press of the global shortcut cancels instead of doing nothing", async () => {
    const { controller, prepare, phase } = harness();
    await prepare();

    void controller.toggle("inline", TARGET);

    expect(phase().kind).toBe("idle");
  });

  test("Enter gives up on dictation and lets the composer send right away", async () => {
    const { controller, prepare, phase, submitted } = harness();
    await prepare();

    expect(controller.requestSubmit(TARGET)).toBe(false);
    expect(phase().kind).toBe("idle");
    expect(submitted()).toBe(0);
  });
});

describe("canceling while transcribing", () => {
  test("cancels the session, so the speech engine is free for the next dictation", async () => {
    const { controller, record, canceled, finishes, inserted, phase } = harness();
    await record();
    const stopping = controller.stop();

    controller.cancel();
    finishes[0]?.resolve("too late");
    await stopping;

    expect(canceled()).toBe(1);
    expect(inserted).toEqual([]);
    expect(phase().kind).toBe("idle");
  });

  test("a late transcript does not disturb the dictation that replaced it", async () => {
    const { controller, record, finishes, inserted, phase } = harness();
    await record();
    const stopping = controller.stop();
    controller.cancel();
    await record();

    finishes[0]?.resolve("from the first dictation");
    await stopping;

    expect(inserted).toEqual([]);
    expect(phase().kind).toBe("recording");
  });
});

describe("callbacks from a dictation that is over", () => {
  test("do not move the meter, the preview or the phase of the next one", async () => {
    const { controller, record, inputs, phase } = harness();
    await record();
    controller.cancel();
    await record();

    inputs[0]?.onLevel(0.9, 60_000);
    inputs[0]?.onPreview("stale words");
    inputs[0]?.onLimit();

    expect(controller.live.get()).toMatchObject({ level: 0, elapsedMs: 0, preview: "" });
    expect(phase().kind).toBe("recording");
  });
});

describe("when transcription fails", () => {
  test("Try again transcribes the same recording instead of asking to repeat it", async () => {
    const { controller, record, opens, finishes, inserted, phase } = harness();
    await record();
    const stopping = controller.stop();
    finishes[0]?.reject(new Error("The speech engine stopped."));
    await stopping;
    expect(phase()).toMatchObject({
      kind: "error",
      targetId: TARGET,
      problem: { title: "Transcription failed" },
    });

    const retrying = controller.retry();
    expect(phase().kind).toBe("transcribing");
    finishes[1]?.resolve("fix the flaky test");
    await retrying;

    expect(inserted).toEqual(["fix the flaky test"]);
    expect(opens).toHaveLength(1);
    expect(phase().kind).toBe("idle");
  });

  test("a send requested before the failure still happens after the retry", async () => {
    const { controller, record, finishes, submitted } = harness();
    await record();
    controller.requestSubmit(TARGET);
    finishes[0]?.reject(new Error("The speech engine stopped."));
    while (controller.getSnapshot().phase.kind !== "error") await Bun.sleep(0);

    const retrying = controller.retry();
    finishes[1]?.resolve("ship it");
    await retrying;

    expect(submitted()).toBe(1);
  });

  test("dismissing the problem lets the recording go", async () => {
    const { controller, record, finishes, canceled, phase } = harness();
    await record();
    const stopping = controller.stop();
    finishes[0]?.reject(new Error("The speech engine stopped."));
    await stopping;

    controller.dismissError();

    expect(canceled()).toBe(1);
    expect(phase().kind).toBe("idle");
  });
});

describe("an accidental tap", () => {
  test("ends quietly when the recording was too short to hold a word", async () => {
    const { controller, record, inputs, finishes, phase } = harness();
    await record();
    inputs[0]?.onLevel(0.01, 180);

    const stopping = controller.stop();
    finishes[0]?.resolve("");
    await stopping;

    expect(phase().kind).toBe("idle");
  });

  test("still reports a longer recording with no speech in it", async () => {
    const { controller, record, inputs, finishes, phase } = harness();
    await record();
    inputs[0]?.onLevel(0.01, 3_000);

    const stopping = controller.stop();
    finishes[0]?.resolve("");
    await stopping;

    expect(phase()).toMatchObject({ kind: "error", problem: { title: "No speech detected" } });
  });
});
