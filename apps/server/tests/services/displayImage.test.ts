import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { fitForDisplay, readDisplayBounds } from "../../src/services/displayImage.ts";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const picture = (width: number, height: number) => new Bun.Image(PIXEL).resize(width, height);
const pngOf = async (width: number, height: number) => ({
  bytes: await picture(width, height).png().bytes(),
  mimeType: "image/png",
});

const sizeOf = async (bytes: Uint8Array) => {
  const { width, height } = await new Bun.Image(bytes).metadata();
  return { width, height };
};

const read = (query: string) => readDisplayBounds(new URLSearchParams(query));

/** Marks a JPEG as taken with the camera turned a quarter, as phones do. */
const turned = (jpeg: Uint8Array) => {
  const tiff = Buffer.from("4d4d002a00000008000101120003000000010006000000000000", "hex");
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const marker = Buffer.from([0xff, 0xe1, 0, body.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), marker, body, jpeg.subarray(2)]);
};

test("reads one bounded size and ignores anything else", () => {
  expect(read("inside=240x176")).toEqual({ mode: "inside", width: 240, height: 176 });
  expect(read("path=a.png&cover=24x24")).toEqual({ mode: "cover", width: 24, height: 24 });
  for (const query of ["", "inside=0x10", "inside=5000x10", "inside=99999x1", "cover=ax1"])
    expect(read(query)).toBeNull();
});

test("shrinks a picture to fit inside or to cover the box", async () => {
  const image = await pngOf(800, 400);
  const inside = await Effect.runPromise(
    fitForDisplay(image, { mode: "inside", width: 200, height: 200 }),
  );
  expect(inside.mimeType).toBe("image/webp");
  expect(await sizeOf(inside.bytes)).toEqual({ width: 200, height: 100 });
  const cover = await Effect.runPromise(
    fitForDisplay(image, { mode: "cover", width: 200, height: 200 }),
  );
  expect(await sizeOf(cover.bytes)).toEqual({ width: 400, height: 200 });
});

test("keeps a phone photo the right way up", async () => {
  const jpeg = turned(await picture(800, 400).jpeg({ quality: 90 }).bytes());
  const shown = await Effect.runPromise(
    fitForDisplay(
      { bytes: jpeg, mimeType: "image/jpeg" },
      { mode: "inside", width: 200, height: 200 },
    ),
  );
  expect(await sizeOf(shown.bytes)).toEqual({ width: 100, height: 200 });
});

test("sends small, moving, vector and broken pictures as they are stored", async () => {
  const bounds = { mode: "inside", width: 100, height: 100 } as const;
  const small = await pngOf(50, 50);
  const large = await pngOf(400, 400);
  const moving = {
    bytes: Buffer.concat([large.bytes.subarray(0, 33), Buffer.from("acTL"), large.bytes]),
    mimeType: "image/png",
  };
  const vector = { bytes: Buffer.from("<svg/>"), mimeType: "image/svg+xml" };
  const broken = { bytes: Buffer.from("not a picture"), mimeType: "image/png" };
  for (const image of [small, moving, vector, broken])
    expect(await Effect.runPromise(fitForDisplay(image, bounds))).toBe(image);
  expect(await Effect.runPromise(fitForDisplay(large, null))).toBe(large);
});
