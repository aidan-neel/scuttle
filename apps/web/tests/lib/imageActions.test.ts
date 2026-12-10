import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { GalleryImage } from "../../src/components/thread/markdownImages.ts";

type ImageActionsModule = typeof import("../../src/lib/imageActions.ts");

let actions: ImageActionsModule;
const realFetch = globalThis.fetch;
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

const pngBlob = () => new Blob([PNG_BYTES], { type: "image/png" });
const jpegBlob = () => new Blob(["jpeg"], { type: "image/jpeg" });

class FakeClipboardItem {
  static instances: FakeClipboardItem[] = [];
  readonly data: Record<string, Blob>;

  constructor(data: Record<string, Blob>) {
    this.data = data;
    FakeClipboardItem.instances.push(this);
  }
}

beforeAll(async () => {
  GlobalRegistrator.register();
  actions = await import("../../src/lib/imageActions.ts");
});

afterEach(() => {
  globalThis.fetch = realFetch;
  FakeClipboardItem.instances = [];
  Reflect.deleteProperty(globalThis, "ClipboardItem");
  Reflect.deleteProperty(navigator, "clipboard");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const installClipboard = (writeText: (text: string) => Promise<void> = async () => undefined) => {
  const written: Blob[] = [];
  Object.defineProperty(globalThis, "ClipboardItem", {
    value: FakeClipboardItem,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, "clipboard", {
    value: {
      write: async (items: FakeClipboardItem[]) => {
        for (const item of items) written.push(...Object.values(item.data));
      },
      writeText,
    },
    configurable: true,
  });

  return written;
};

const remoteImage = (url = "https://example.com/diagram.png"): GalleryImage => ({
  source: { kind: "remote", url },
  alt: "Diagram",
  name: "diagram.png",
});

describe("fetchImageBlob", () => {
  test("fetches with no-store and returns the blob", async () => {
    const seen: Array<{ readonly input: string; readonly init: RequestInit | undefined }> = [];
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push({ input: String(input), init });
        return new Response(PNG_BYTES, { headers: { "content-type": "image/png" } });
      },
      { preconnect: realFetch.preconnect },
    );

    const blob = await actions.fetchImageBlob("https://example.com/a.png");

    expect(blob?.type).toBe("image/png");
    expect(seen).toEqual([{ input: "https://example.com/a.png", init: { cache: "no-store" } }]);
  });

  test("returns null for a non-ok response and for a rejected fetch", async () => {
    globalThis.fetch = Object.assign(async () => new Response("no", { status: 404 }), {
      preconnect: realFetch.preconnect,
    });
    expect(await actions.fetchImageBlob("https://example.com/missing.png")).toBeNull();

    globalThis.fetch = Object.assign(
      async () => {
        throw new Error("offline");
      },
      { preconnect: realFetch.preconnect },
    );
    expect(await actions.fetchImageBlob("https://example.com/a.png")).toBeNull();
  });
});

describe("convertImageBlobToPng", () => {
  test("passes a PNG through unchanged", async () => {
    const blob = pngBlob();
    expect(await actions.convertImageBlobToPng(blob)).toBe(blob);
  });

  test("rejects a non-image blob instead of writing it to the clipboard", async () => {
    await expect(
      actions.convertImageBlobToPng(new Blob(["x"], { type: "text/plain" })),
    ).rejects.toThrow("could not be converted");
  });

  test("falls back to Image decoding when createImageBitmap rejects an SVG blob", async () => {
    const svgBlob = new Blob(["<svg xmlns='http://www.w3.org/2000/svg'></svg>"], {
      type: "image/svg+xml",
    });
    const pngOut = pngBlob();
    let drawnWith: unknown = null;

    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 16;
      naturalHeight = 8;
      private srcValue = "";

      set src(value: string) {
        this.srcValue = value;
        queueMicrotask(() => this.onload?.());
      }

      get src(): string {
        return this.srcValue;
      }
    }

    const originalCreateImageBitmap = Reflect.get(globalThis, "createImageBitmap") as
      | typeof createImageBitmap
      | undefined;
    const originalImage = Reflect.get(globalThis, "Image") as typeof Image;
    const originalCreateObjectURL = Reflect.get(URL, "createObjectURL") as
      | typeof URL.createObjectURL
      | undefined;
    const originalRevokeObjectURL = Reflect.get(URL, "revokeObjectURL") as
      | typeof URL.revokeObjectURL
      | undefined;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalToBlob = HTMLCanvasElement.prototype.toBlob;

    Reflect.set(globalThis, "createImageBitmap", async () => {
      throw new DOMException("SVG is not decodable as a bitmap.", "InvalidStateError");
    });
    Reflect.set(globalThis, "Image", FakeImage);
    Reflect.set(URL, "createObjectURL", () => "blob:fake-svg");
    Reflect.set(URL, "revokeObjectURL", () => undefined);
    Reflect.set(HTMLCanvasElement.prototype, "getContext", () => ({
      drawImage: (source: unknown) => {
        drawnWith = source;
      },
    }));
    Reflect.set(HTMLCanvasElement.prototype, "toBlob", (callback: (blob: Blob | null) => void) => {
      callback(pngOut);
    });

    try {
      const result = await actions.convertImageBlobToPng(svgBlob);

      expect(result).toBe(pngOut);
      expect(result.type).toBe("image/png");
      expect(drawnWith).toBeInstanceOf(FakeImage);
    } finally {
      if (originalCreateImageBitmap === undefined) {
        Reflect.deleteProperty(globalThis, "createImageBitmap");
      } else {
        Reflect.set(globalThis, "createImageBitmap", originalCreateImageBitmap);
      }
      Reflect.set(globalThis, "Image", originalImage);
      if (originalCreateObjectURL === undefined) {
        Reflect.deleteProperty(URL, "createObjectURL");
      } else {
        Reflect.set(URL, "createObjectURL", originalCreateObjectURL);
      }
      if (originalRevokeObjectURL === undefined) {
        Reflect.deleteProperty(URL, "revokeObjectURL");
      } else {
        Reflect.set(URL, "revokeObjectURL", originalRevokeObjectURL);
      }
      Reflect.set(HTMLCanvasElement.prototype, "getContext", originalGetContext);
      Reflect.set(HTMLCanvasElement.prototype, "toBlob", originalToBlob);
    }
  });
});

describe("copyImageToClipboard", () => {
  test("writes a fetched PNG to the clipboard as a ClipboardItem", async () => {
    const written = installClipboard();

    await actions.copyImageToClipboard("https://example.com/a.png", {
      fetchImageBlob: async () => pngBlob(),
    });

    expect(written).toHaveLength(1);
    expect(written[0]?.type).toBe("image/png");
    expect(FakeClipboardItem.instances[0]?.data["image/png"]).toBe(written[0]);
  });

  test("converts a JPEG to PNG before writing it", async () => {
    const written = installClipboard();

    await actions.copyImageToClipboard("https://example.com/a.jpg", {
      fetchImageBlob: async () => jpegBlob(),
      convertToPng: async (blob) => {
        expect(blob.type).toBe("image/jpeg");
        return pngBlob();
      },
    });

    expect(written.map((blob) => blob.type)).toEqual(["image/png"]);
    expect(Object.keys(FakeClipboardItem.instances[0]?.data ?? {})).toEqual(["image/png"]);
  });

  test("fails clearly and writes nothing when the image cannot be loaded", async () => {
    const written = installClipboard();

    await expect(
      actions.copyImageToClipboard("https://example.com/gone.png", {
        fetchImageBlob: async () => null,
      }),
    ).rejects.toThrow("could not be loaded");
    expect(written).toEqual([]);
  });

  test("fails clearly when conversion fails and writes nothing", async () => {
    const written = installClipboard();

    await expect(
      actions.copyImageToClipboard("https://example.com/a.jpg", {
        fetchImageBlob: async () => jpegBlob(),
        convertToPng: async () => {
          throw new Error("The image could not be converted for copying.");
        },
      }),
    ).rejects.toThrow("could not be converted");
    expect(written).toEqual([]);
  });

  test("fails clearly when the clipboard image API is unavailable", async () => {
    Object.defineProperty(globalThis, "ClipboardItem", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    await expect(
      actions.copyImageToClipboard("https://example.com/a.png", {
        fetchImageBlob: async () => pngBlob(),
      }),
    ).rejects.toThrow("isn't supported");
  });

  test("wraps a clipboard rejection with a copy failure", async () => {
    Object.defineProperty(globalThis, "ClipboardItem", {
      value: FakeClipboardItem,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(navigator, "clipboard", {
      value: {
        write: async () => {
          throw new Error("denied by the browser");
        },
        writeText: async () => undefined,
      },
      configurable: true,
    });

    await expect(
      actions.copyImageToClipboard("https://example.com/a.png", {
        fetchImageBlob: async () => pngBlob(),
      }),
    ).rejects.toThrow("could not be copied");
  });
});

describe("saveImage", () => {
  test("saves the fetched blob through saveBlob", async () => {
    const saved: Array<{ readonly type: string; readonly name: string }> = [];

    const result = await actions.saveImage("https://example.com/a.png", "a.png", {
      fetchImageBlob: async () => pngBlob(),
      saveBlob: async (blob, name) => {
        saved.push({ type: blob.type, name });
        return { kind: "saved", path: "/Users/me/Downloads/a.png", fileName: name };
      },
    });

    expect(result).toEqual({
      kind: "saved",
      path: "/Users/me/Downloads/a.png",
      fileName: "a.png",
    });
    expect(saved).toEqual([{ type: "image/png", name: "a.png" }]);
  });

  test("opens the image externally when it cannot be fetched", async () => {
    const opened: string[] = [];
    let saves = 0;

    const result = await actions.saveImage("https://example.com/a.png", "a.png", {
      fetchImageBlob: async () => null,
      saveBlob: async () => {
        saves += 1;
        return { kind: "downloaded" };
      },
      openExternal: (url) => opened.push(url),
    });

    expect(result).toEqual({ kind: "opened-externally" });
    expect(saves).toBe(0);
    expect(opened).toHaveLength(1);
    expect(opened).toEqual(["https://example.com/a.png"]);
  });
});

describe("copyable links and external opening", () => {
  test("uses the remote URL, the local path, and the resolved attachment URL", () => {
    expect(actions.copyableImageLink(remoteImage())).toBe("https://example.com/diagram.png");
    expect(
      actions.copyableImageLink({
        source: { kind: "local", path: "/abs/shot.png" },
        alt: "",
        name: "shot.png",
      }),
    ).toBe("/abs/shot.png");

    const attachment: GalleryImage = {
      source: { kind: "attachment", id: "att-1" },
      alt: "",
      name: "shot.png",
    };
    expect(actions.copyableImageLink(attachment)).toBeNull();
    const resolved = actions.copyableImageLink(attachment, "/api/attachments/att-1");
    expect(resolved?.endsWith("/api/attachments/att-1")).toBe(true);

    expect(
      actions.copyableImageLink({
        source: { kind: "blocked", href: "javascript:alert(1)" },
        alt: "",
        name: "x.png",
      }),
    ).toBeNull();
  });

  test("only remote images open externally", () => {
    const opened: string[] = [];
    const deps = {
      openExternal: (url: string) => opened.push(url),
    };

    expect(actions.externalImageUrl(remoteImage())).toBe("https://example.com/diagram.png");
    expect(actions.openImageExternally(remoteImage(), deps)).toBe(true);
    expect(
      actions.openImageExternally(
        { source: { kind: "local", path: "/abs/shot.png" }, alt: "", name: "shot.png" },
        deps,
      ),
    ).toBe(false);
    expect(opened).toEqual(["https://example.com/diagram.png"]);
  });

  test("copyImageLink writes the link text and fails when there is none", async () => {
    const texts: string[] = [];

    const link = await actions.copyImageLink(remoteImage(), undefined, {
      writeClipboardText: async (text) => {
        texts.push(text);
      },
    });

    expect(link).toBe("https://example.com/diagram.png");
    expect(texts).toEqual(["https://example.com/diagram.png"]);

    await expect(
      actions.copyImageLink(
        { source: { kind: "attachment", id: "att-1" }, alt: "", name: "shot.png" },
        undefined,
        {
          writeClipboardText: async (text) => {
            texts.push(text);
          },
        },
      ),
    ).rejects.toThrow("no link or path");
    expect(texts).toHaveLength(1);
  });
});
