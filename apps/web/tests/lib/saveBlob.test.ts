import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  DESKTOP_SAVE_FILE_MAX_BYTES,
  type DesktopBridge,
  type DesktopSaveFileInput,
} from "@scuttle/contracts";

type SaveBlobModule = typeof import("../../src/lib/saveBlob.ts");

let saveBlob: SaveBlobModule["saveBlob"];

beforeAll(async () => {
  GlobalRegistrator.register();
  ({ saveBlob } = await import("../../src/lib/saveBlob.ts"));
});

afterEach(() => {
  Reflect.deleteProperty(window, "scuttleDesktop");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const installBridge = (saveFile: DesktopBridge["saveFile"]) => {
  const bridge: DesktopBridge = {
    getDesktopInfo: async () => ({ platform: "darwin", appVersion: "0.0.0", serverUrl: "" }),
    openExternal: async () => undefined,
    ...(saveFile === undefined ? {} : { saveFile }),
  };
  Object.defineProperty(window, "scuttleDesktop", { value: bridge, configurable: true });
};

const trackAnchorClicks = () => {
  const clicks: Array<{ readonly href: string; readonly download: string }> = [];
  const spy = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicks.push({ href: this.href, download: this.download });
  });

  return { clicks, restore: () => spy.mockRestore() };
};

describe("saveBlob in a browser", () => {
  test("clicks a download link for the blob", async () => {
    const anchors = trackAnchorClicks();
    const result = await saveBlob(new Blob(["hi"], { type: "text/plain" }), "notes.txt");
    anchors.restore();

    expect(result).toEqual({ kind: "downloaded" });
    expect(anchors.clicks).toHaveLength(1);
    expect(anchors.clicks[0]?.download).toBe("notes.txt");
    expect(anchors.clicks[0]?.href.startsWith("blob:")).toBe(true);
  });
});

describe("saveBlob file names", () => {
  test("adds an extension from the blob type when the name has none", async () => {
    const anchors = trackAnchorClicks();
    await saveBlob(new Blob(["x"], { type: "image/png" }), "Dashboard screenshot");
    await saveBlob(new Blob(["x"], { type: "image/jpeg" }), "photo.jpeg");
    await saveBlob(new Blob(["x"]), "unknown");
    anchors.restore();

    expect(anchors.clicks.map((click) => click.download)).toEqual([
      "Dashboard screenshot.png",
      "photo.jpeg",
      "unknown",
    ]);
  });

  test("caps a long name before saving", async () => {
    const anchors = trackAnchorClicks();
    await saveBlob(new Blob(["x"], { type: "image/png" }), "a".repeat(5000));
    anchors.restore();

    expect(anchors.clicks[0]?.download).toBe(`${"a".repeat(200)}.png`);
  });
});

describe("saveBlob in the desktop app", () => {
  test("hands the bytes to the bridge as base64 and never clicks a blob link", async () => {
    const requests: DesktopSaveFileInput[] = [];
    installBridge(async (input) => {
      requests.push(input);
      return { path: "/Users/me/Downloads/shot.png", fileName: "shot.png" };
    });
    const anchors = trackAnchorClicks();

    const result = await saveBlob(
      new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }),
      "shot.png",
    );
    anchors.restore();

    expect(requests).toEqual([{ fileName: "shot.png", base64: "iVBORw==" }]);
    expect(result).toEqual({
      kind: "saved",
      path: "/Users/me/Downloads/shot.png",
      fileName: "shot.png",
    });
    expect(anchors.clicks).toEqual([]);
  });

  test("fails with a clear error when the desktop app has no saveFile", async () => {
    installBridge(undefined);
    const anchors = trackAnchorClicks();

    await expect(saveBlob(new Blob(["x"]), "a.png")).rejects.toThrow("Update Scuttle");
    anchors.restore();

    expect(anchors.clicks).toEqual([]);
  });

  test("refuses a blob over the desktop size limit before reading it", async () => {
    const requests: DesktopSaveFileInput[] = [];
    installBridge(async (input) => {
      requests.push(input);
      return { path: "", fileName: "" };
    });
    const huge = new Blob([new Uint8Array(DESKTOP_SAVE_FILE_MAX_BYTES + 1)]);

    await expect(saveBlob(huge, "huge.png")).rejects.toThrow("larger than the 32 MB");
    expect(requests).toEqual([]);
  });

  test("passes a bridge failure through to the caller", async () => {
    installBridge(async () => {
      throw new Error("Disk full.");
    });

    await expect(saveBlob(new Blob(["x"]), "a.png")).rejects.toThrow("Disk full.");
  });
});
