import { beforeEach, describe, expect, test } from "bun:test";
import type { LensSubmitPayload, SendTurnInput, UploadedAttachment } from "@scuttle/contracts";
import { DEFAULT_LENS_SHORTCUT, formatLensPrompt } from "@scuttle/shared/lens";
import { readPreferences, writePreference } from "../../src/components/settings/preferences.ts";
import { submitLensPayload } from "../../src/lens/lensSubmission.ts";
import { base64PngToFile } from "../../src/lens/renderAnnotatedImage.ts";

const PREFERENCES_KEY = "scuttle.preferences.v1";
const PNG_BASE64 = btoa("PNG-DATA");

const installStorage = () => {
  const store = new Map<string, string>();
  const storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  if (typeof globalThis.window === "undefined") {
    Object.defineProperty(globalThis, "window", {
      value: {
        dispatchEvent: () => true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      configurable: true,
      writable: true,
    });
  }
};

const storedBlob = (): unknown => JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? "null");

const payloadFor = (targetThreadId: string | null): LensSubmitPayload => ({
  sessionId: "session-1",
  imageBase64: PNG_BASE64,
  mimeType: "image/png",
  appName: "Google Chrome",
  windowTitle: "Dashboard",
  boxes: [
    {
      id: "box-1",
      index: 1,
      x: 0.1,
      y: 0.2,
      width: 0.3,
      height: 0.4,
      note: "Fix the header spacing",
    },
  ],
  prompt: formatLensPrompt({
    appName: "Google Chrome",
    windowTitle: "Dashboard",
    boxes: [{ index: 1, note: "Fix the header spacing" }],
  }),
  targetThreadId,
});

describe("Lens preferences", () => {
  beforeEach(installStorage);

  test("a fresh install enables Lens with the ctrl+space default shortcut", () => {
    expect(readPreferences().lensEnabled).toBe(true);
    expect(readPreferences().lensShortcutChord).toBe(DEFAULT_LENS_SHORTCUT);
    expect(DEFAULT_LENS_SHORTCUT).toBe("ctrl+space");
  });

  test("changing Lens preferences persists them without pinning unrelated defaults", () => {
    writePreference("lensEnabled", false);
    writePreference("lensShortcutChord", "alt+shift+l");

    expect(readPreferences().lensEnabled).toBe(false);
    expect(readPreferences().lensShortcutChord).toBe("alt+shift+l");
    expect(storedBlob()).toEqual({ lensEnabled: false, lensShortcutChord: "alt+shift+l" });
  });

  test("stored Lens preferences survive a reload", () => {
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({ lensEnabled: false, lensShortcutChord: "mod+shift+s" }),
    );
    expect(readPreferences().lensEnabled).toBe(false);
    expect(readPreferences().lensShortcutChord).toBe("mod+shift+s");
  });
});

describe("base64PngToFile", () => {
  test("decodes base64 into a named PNG file, accepting a data URL prefix", async () => {
    const file = base64PngToFile(`data:image/png;base64,${PNG_BASE64}`, "lens-test.png");
    expect(file.name).toBe("lens-test.png");
    expect(file.type).toBe("image/png");
    expect(await file.text()).toBe("PNG-DATA");
  });
});

describe("submitLensPayload", () => {
  test("uploads the annotated PNG and sends the prompt to the target thread", async () => {
    const calls: Array<{ readonly kind: string; readonly value: unknown }> = [];
    const uploaded: UploadedAttachment = {
      id: "att-1",
      kind: "image",
      name: "lens-google-chrome-20261216T102030123Z.png",
      mimeType: "image/png",
      sizeBytes: 8,
      url: "/api/attachments/att-1",
    };
    const payload = payloadFor("thread-1");

    const attachment = await submitLensPayload(payload, {
      capturedAt: "2026-12-16T10:20:30.123Z",
      uploadAttachment: async (file) => {
        calls.push({ kind: "upload", value: file });
        expect(file.name).toBe("lens-google-chrome-20261216T102030123Z.png");
        expect(file.type).toBe("image/png");
        expect(await file.text()).toBe("PNG-DATA");
        return uploaded;
      },
      sendTurn: async (threadId, input: SendTurnInput) => {
        calls.push({ kind: "send", value: { threadId, input } });
        return { kind: "started" };
      },
    });

    expect(attachment).toEqual(uploaded);
    expect(calls.map((call) => call.kind)).toEqual(["upload", "send"]);
    expect(calls[1]?.value).toEqual({
      threadId: "thread-1",
      input: {
        prompt: "[Lens: Google Chrome — Dashboard]\n\n1. Fix the header spacing",
        attachments: [
          {
            id: uploaded.id,
            kind: uploaded.kind,
            name: uploaded.name,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
          },
        ],
      },
    });
  });

  test("refuses to upload or send without an open thread", async () => {
    let uploadCalled = false;
    let sendCalled = false;

    await expect(
      submitLensPayload(payloadFor(null), {
        uploadAttachment: async () => {
          uploadCalled = true;
          throw new Error("should not upload");
        },
        sendTurn: async () => {
          sendCalled = true;
        },
      }),
    ).rejects.toThrow("No open thread");

    expect(uploadCalled).toBe(false);
    expect(sendCalled).toBe(false);
  });

  test("propagates upload failures before sending", async () => {
    let sendCalled = false;

    await expect(
      submitLensPayload(payloadFor("thread-1"), {
        uploadAttachment: async () => {
          throw new Error("Upload failed.");
        },
        sendTurn: async () => {
          sendCalled = true;
        },
      }),
    ).rejects.toThrow("Upload failed.");

    expect(sendCalled).toBe(false);
  });
});
