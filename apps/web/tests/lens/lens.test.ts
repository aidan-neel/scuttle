import { beforeEach, describe, expect, test } from "bun:test";
import type { LensSubmitPayload, SendTurnInput, UploadedAttachment } from "@scuttle/contracts";
import { DEFAULT_LENS_SHORTCUT, formatLensPrompt } from "@scuttle/shared/lens";
import { mergeSavedDrafts } from "../../src/components/home/ComposerDraftPlugin.tsx";
import {
  readComposerDraft,
  saveComposerDraft,
  type SavedDraft,
} from "../../src/components/home/composerDrafts.ts";
import type { ComposerHandle } from "../../src/components/home/Composer.tsx";
import { readPreferences, writePreference } from "../../src/components/settings/preferences.ts";
import {
  deliverHomeComposerDraft,
  HOME_DRAFT_KEY,
  registerHomeComposer,
} from "../../src/lens/homeDraftBridge.ts";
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

  test("a fresh install enables Lens with the mod+shift+space default shortcut", () => {
    expect(readPreferences().lensEnabled).toBe(true);
    expect(readPreferences().lensShortcutChord).toBe(DEFAULT_LENS_SHORTCUT);
    expect(DEFAULT_LENS_SHORTCUT).toBe("mod+shift+space");
  });

  test("changing Lens preferences persists them without pinning unrelated defaults", () => {
    writePreference("lensEnabled", false);
    writePreference("lensShortcutChord", "alt+shift+l");

    expect(readPreferences().lensEnabled).toBe(false);
    expect(readPreferences().lensShortcutChord).toBe("alt+shift+l");
    expect(storedBlob()).toEqual({
      lensEnabled: false,
      lensShortcutChord: "alt+shift+l",
      lensShortcutSetSinceMove: true,
    });
  });

  test("stored Lens preferences survive a reload", () => {
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({ lensEnabled: false, lensShortcutChord: "mod+shift+s" }),
    );
    expect(readPreferences().lensEnabled).toBe(false);
    expect(readPreferences().lensShortcutChord).toBe("mod+shift+s");
  });

  test("a saved previous default moves to the new default and stays moved after other changes", () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ lensShortcutChord: "mod+space" }));
    expect(readPreferences().lensShortcutChord).toBe(DEFAULT_LENS_SHORTCUT);

    writePreference("lensEnabled", false);

    expect(storedBlob()).toEqual({ lensEnabled: false });
    expect(readPreferences().lensShortcutChord).toBe(DEFAULT_LENS_SHORTCUT);
  });

  test("Ctrl+Space chosen again after the move survives a reload", () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ lensShortcutChord: "mod+space" }));
    expect(readPreferences().lensShortcutChord).toBe(DEFAULT_LENS_SHORTCUT);

    writePreference("lensShortcutChord", "mod+space");
    const saved = localStorage.getItem(PREFERENCES_KEY);
    localStorage.removeItem(PREFERENCES_KEY);
    readPreferences();
    localStorage.setItem(PREFERENCES_KEY, saved ?? "");

    expect(readPreferences().lensShortcutChord).toBe("mod+space");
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
      addToComposer: () => {
        calls.push({ kind: "composer", value: null });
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
        promptChips: [
          {
            start: 0,
            end: payload.prompt.length,
            chip: {
              kind: "lens",
              attachment: 0,
              label: "Dashboard",
              noteCount: 1,
            },
          },
        ],
      },
    });
  });

  test("uploads the PNG and adds a draft to the Home composer without an open thread", async () => {
    const calls: Array<{ readonly kind: string; readonly value: unknown }> = [];
    const uploaded: UploadedAttachment = {
      id: "att-1",
      kind: "image",
      name: "lens-google-chrome-20261216T102030123Z.png",
      mimeType: "image/png",
      sizeBytes: 8,
      url: "/api/attachments/att-1",
    };
    const payload = payloadFor(null);

    const attachment = await submitLensPayload(payload, {
      capturedAt: "2026-12-16T10:20:30.123Z",
      uploadAttachment: async (file) => {
        calls.push({ kind: "upload", value: file });
        expect(file.name).toBe("lens-google-chrome-20261216T102030123Z.png");
        expect(file.type).toBe("image/png");
        expect(await file.text()).toBe("PNG-DATA");
        return uploaded;
      },
      sendTurn: async () => {
        calls.push({ kind: "send", value: null });
      },
      addToComposer: (draft) => {
        calls.push({ kind: "composer", value: draft });
      },
    });

    expect(attachment).toEqual(uploaded);
    expect(calls.map((call) => call.kind)).toEqual(["upload", "composer"]);
    expect(calls[1]?.value).toEqual({
      text: "",
      images: [],
      embeds: [
        {
          at: 0,
          imagesBefore: 0,
          embed: {
            kind: "lens",
            id: uploaded.id,
            label: "Dashboard",
            appName: "Google Chrome",
            windowTitle: "Dashboard",
            noteCount: 1,
            prompt: "[Lens: Google Chrome — Dashboard]\n\n1. Fix the header spacing",
            sizeBytes: uploaded.sizeBytes,
            previewUrl: null,
            attachment: {
              id: uploaded.id,
              kind: uploaded.kind,
              name: uploaded.name,
              mimeType: uploaded.mimeType,
              sizeBytes: uploaded.sizeBytes,
            },
          },
        },
      ],
    });
  });

  test("propagates upload failures before sending", async () => {
    let sendCalled = false;
    let composerCalled = false;

    await expect(
      submitLensPayload(payloadFor("thread-1"), {
        uploadAttachment: async () => {
          throw new Error("Upload failed.");
        },
        sendTurn: async () => {
          sendCalled = true;
        },
        addToComposer: () => {
          composerCalled = true;
        },
      }),
    ).rejects.toThrow("Upload failed.");

    expect(sendCalled).toBe(false);
    expect(composerCalled).toBe(false);
  });
});

describe("homeDraftBridge", () => {
  beforeEach(installStorage);

  const LENS_DRAFT: SavedDraft = {
    text: "[Lens: Chrome — Dashboard]\n\n1. Fix spacing",
    images: [{ id: "att-1", name: "lens.png", mimeType: "image/png", sizeBytes: 8, at: 43 }],
    embeds: [],
  };

  test("merges with an existing saved home draft and navigates home when unmounted", () => {
    const existing: SavedDraft = {
      text: "Existing home text",
      images: [],
      embeds: [],
    };
    saveComposerDraft(HOME_DRAFT_KEY, existing);
    let navigated = 0;

    deliverHomeComposerDraft(LENS_DRAFT, () => {
      navigated += 1;
    });

    expect(navigated).toBe(1);
    expect(readComposerDraft(HOME_DRAFT_KEY)).toEqual(mergeSavedDrafts(existing, LENS_DRAFT));
  });

  test("appends to the mounted composer and focuses it without saving or navigating", () => {
    const appended: SavedDraft[] = [];
    let focused = 0;
    const handle: ComposerHandle = {
      setDraft: () => undefined,
      appendDraft: (draft) => {
        appended.push(draft);
      },
      focus: () => {
        focused += 1;
      },
    };
    const unregister = registerHomeComposer(handle);
    let navigated = 0;

    deliverHomeComposerDraft(LENS_DRAFT, () => {
      navigated += 1;
    });
    unregister();

    expect(appended).toEqual([LENS_DRAFT]);
    expect(focused).toBe(1);
    expect(navigated).toBe(0);
    expect(readComposerDraft(HOME_DRAFT_KEY)).toBeNull();
  });
});
