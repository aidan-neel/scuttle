import { afterEach, expect, test } from "bun:test";
import {
  displayImageSrc,
  previewImageSrc,
} from "../../../src/components/thread/displayImageSrc.ts";

const original = globalThis.window;

const showAt = (devicePixelRatio: number) =>
  Reflect.set(globalThis, "window", { devicePixelRatio });

afterEach(() => {
  if (original === undefined) Reflect.deleteProperty(globalThis, "window");
  else Reflect.set(globalThis, "window", original);
});

test("asks for the preview's size in device pixels, in half steps up to three times", () => {
  showAt(1);
  expect(displayImageSrc("/api/attachments/a", "thumbnail")).toBe(
    "/api/attachments/a?inside=240x176",
  );
  showAt(1.1);
  expect(displayImageSrc("/api/attachments/a", "chip")).toBe("/api/attachments/a?cover=36x36");
  showAt(4);
  expect(displayImageSrc("/api/attachments/a", "chip")).toBe("/api/attachments/a?cover=72x72");
});

test("keeps the parameters an address already has and leaves unsent pictures alone", () => {
  showAt(1);
  expect(displayImageSrc("/api/threads/t/local-image?path=a.png", "tile")).toBe(
    "/api/threads/t/local-image?path=a.png&cover=480x304",
  );
  expect(displayImageSrc("blob:http://x/1", "single")).toBe("blob:http://x/1");
});

test("only resizes pictures Scuttle's own server sends", () => {
  showAt(1);
  const remote = "https://example.com/a.png";
  expect(previewImageSrc({ kind: "remote", url: remote }, remote, "single")).toBe(remote);
});
