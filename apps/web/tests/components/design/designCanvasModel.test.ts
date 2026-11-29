import { describe, expect, test } from "bun:test";
import { DesignArtboard, DesignComment, DesignFile, DesignFileDetail } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  base64ToBytes,
  boundsOfPoints,
  buildCommentThreadMessage,
  buildPreviewSrcDoc,
  clampZoom,
  composeCommentBody,
  computeFitViewport,
  computeSingleViewport,
  downloadFileName,
  frameFromDrag,
  markFromPoints,
  MAX_ZOOM,
  MIN_ZOOM,
  nextUntitledName,
  normalizeDragRect,
  normalizeTokenName,
  openCommentsOn,
  parseCommentMarkRect,
  parseDimension,
  pickActivePage,
  pointsToPath,
  removeArtboard,
  removeComment,
  screenToWorld,
  stepArtboardId,
  stepZoom,
  stripCommentMark,
  toolForKey,
  upsertArtboard,
  upsertComment,
  type Viewport,
  wheelZoomFactor,
  zoomAroundPoint,
} from "../../../src/components/design/designCanvasModel.ts";

const at = "2026-11-27T00:00:00.000Z";

const makeArtboard = (overrides: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(DesignArtboard)({
    id: "ab-1",
    fileId: "file-1",
    pageId: "page-1",
    name: "Checkout",
    x: 0,
    y: 0,
    width: 1440,
    height: 900,
    fitContent: false,
    background: "#ffffff",
    html: "<main class='hero'>Pay $83.20</main>",
    css: ".hero { padding: 48px; }",
    working: false,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  });

const makeDetail = () =>
  Schema.decodeUnknownSync(DesignFileDetail)({
    file: { id: "file-1", name: "Checkout redesign", createdAt: at, updatedAt: at },
    pages: [
      {
        id: "page-1",
        fileId: "file-1",
        name: "Flows",
        orderIndex: 0,
        createdAt: at,
        updatedAt: at,
      },
      {
        id: "page-2",
        fileId: "file-1",
        name: "Specs",
        orderIndex: 1,
        createdAt: at,
        updatedAt: at,
      },
    ],
    tokens: [],
    artboards: [makeArtboard()],
  });

const worldPoint = (v: Viewport, screen: { x: number; y: number }) => ({
  x: (screen.x - v.x) / v.zoom,
  y: (screen.y - v.y) / v.zoom,
});

describe("clampZoom", () => {
  test("keeps zoom inside the supported range", () => {
    expect(clampZoom(0.001)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(0.5)).toBe(0.5);
  });

  test("falls back to 100% when zoom is not finite", () => {
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("computeFitViewport", () => {
  test("centres all artboards inside the padded canvas", () => {
    const rects = [
      { x: 0, y: 0, width: 1440, height: 900 },
      { x: 1520, y: 0, width: 390, height: 844 },
    ];
    const size = { width: 1000, height: 600 };
    const v = computeFitViewport(rects, size, 50);
    const contentW = 1910 * v.zoom;
    const contentH = 900 * v.zoom;
    expect(v.zoom).toBeCloseTo(900 / 1910, 5);
    expect(v.x).toBeCloseTo((1000 - contentW) / 2, 5);
    expect(v.y).toBeCloseTo((600 - contentH) / 2, 5);
  });

  test("never zooms past 100% for small artboards", () => {
    const v = computeFitViewport([{ x: 100, y: 40, width: 200, height: 100 }], {
      width: 1200,
      height: 800,
    });
    expect(v.zoom).toBe(1);
    expect(v.x).toBe((1200 - 200) / 2 - 100);
    expect(v.y).toBe((800 - 100) / 2 - 40);
  });

  test("returns the default viewport when there is nothing to frame", () => {
    expect(computeFitViewport([], { width: 800, height: 600 }).zoom).toBe(1);
    expect(
      computeFitViewport([{ x: 0, y: 0, width: 10, height: 10 }], { width: 0, height: 0 }),
    ).toEqual(computeFitViewport([], { width: 800, height: 600 }));
  });
});

describe("zoomAroundPoint", () => {
  test("keeps the world point under the cursor fixed", () => {
    const before: Viewport = { x: 120, y: -40, zoom: 0.5 };
    const cursor = { x: 640, y: 360 };
    const after = zoomAroundPoint(before, 2, cursor);
    expect(after.zoom).toBe(2);
    const a = worldPoint(before, cursor);
    const b = worldPoint(after, cursor);
    expect(b.x).toBeCloseTo(a.x, 9);
    expect(b.y).toBeCloseTo(a.y, 9);
  });

  test("clamps the requested zoom", () => {
    expect(zoomAroundPoint({ x: 0, y: 0, zoom: 1 }, 50, { x: 0, y: 0 }).zoom).toBe(MAX_ZOOM);
  });
});

describe("zoom steps and wheel", () => {
  test("steps to the next preset in each direction", () => {
    expect(stepZoom(1, "in")).toBe(1.25);
    expect(stepZoom(1, "out")).toBe(0.75);
    expect(stepZoom(0.8, "out")).toBe(0.75);
    expect(stepZoom(MAX_ZOOM, "in")).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, "out")).toBe(MIN_ZOOM);
  });

  test("zooms in on negative wheel delta and caps large line deltas", () => {
    expect(wheelZoomFactor(-10, 0)).toBeGreaterThan(1);
    expect(wheelZoomFactor(10, 0)).toBeLessThan(1);
    expect(wheelZoomFactor(30, 1)).toBeCloseTo(Math.exp(-0.4), 9);
  });
});

describe("buildPreviewSrcDoc", () => {
  const tokens = [
    { name: "--brand", value: "#2f6bf0" },
    { name: "radius-card", value: "12px" },
    { name: "bad name;}", value: "red" },
  ];

  test("injects tokens on :root, normalising names and dropping invalid ones", () => {
    const doc = buildPreviewSrcDoc(makeArtboard(), tokens);
    expect(doc).toContain(":root { --brand: #2f6bf0; --radius-card: 12px; }");
    expect(doc).not.toContain("bad name");
  });

  test("includes background, fixed height, custom CSS, and body HTML", () => {
    const doc = buildPreviewSrcDoc(makeArtboard(), []);
    expect(doc).toContain("body{background: #ffffff;");
    expect(doc).toContain("height: 900px;");
    expect(doc).toContain(".hero { padding: 48px; }");
    expect(doc).toContain("<body>\n<main class='hero'>Pay $83.20</main>\n</body>");
    expect(doc).not.toContain(":root {");
  });

  test("blocks scripts with a CSP and omits the fixed height for fit-content", () => {
    const doc = buildPreviewSrcDoc(makeArtboard({ fitContent: true }), []);
    expect(doc).toContain("Content-Security-Policy");
    expect(doc).toContain("default-src 'none'");
    expect(doc).not.toContain("height: 900px;");
  });

  test("cannot break out of the style element through CSS, tokens, or background", () => {
    const doc = buildPreviewSrcDoc(
      makeArtboard({
        css: "a{}</style><img src=x onerror=alert(1)>",
        background: "red</style><b>",
      }),
      [{ name: "--x", value: "1px}</style><i>" }],
    );
    const styleBody = doc.slice(doc.indexOf("<style>"), doc.indexOf("</style>"));
    expect(doc.match(/<\/style>/gi)).toHaveLength(1);
    expect(styleBody).toContain("<\\/style><img");
    expect(styleBody).toContain("--x: 1px/stylei;");
    expect(styleBody).toContain("body{background: red/styleb;");
  });
});

describe("detail updates", () => {
  test("upserts artboards for the open file and ignores other files", () => {
    const detail = makeDetail();
    const moved = makeArtboard({ x: 400, working: true });
    expect(upsertArtboard(detail, moved).artboards).toEqual([moved]);
    const added = makeArtboard({ id: "ab-2", name: "Mobile" });
    expect(upsertArtboard(detail, added).artboards.map((a) => a.name)).toEqual([
      "Checkout",
      "Mobile",
    ]);
    const foreign = makeArtboard({ id: "ab-3", fileId: "file-9" });
    expect(upsertArtboard(detail, foreign)).toBe(detail);
  });

  test("removes deleted artboards", () => {
    const detail = makeDetail();
    expect(removeArtboard(detail, makeArtboard().id).artboards).toEqual([]);
  });

  test("picks the preferred page, then the agent selection, then the first page", () => {
    const detail = makeDetail();
    expect(pickActivePage(detail, "page-2")?.name).toBe("Specs");
    expect(pickActivePage(detail, "missing")?.name).toBe("Flows");
    const selected = Schema.decodeUnknownSync(DesignFileDetail)({
      ...detail,
      selection: { fileId: "file-1", pageId: "page-2", nodeIds: [], updatedAt: at },
    });
    expect(pickActivePage(selected, null)?.name).toBe("Specs");
  });
});

describe("small helpers", () => {
  test("parses artboard dimensions within bounds", () => {
    expect(parseDimension(" 390 ")).toBe(390);
    expect(parseDimension("820.6")).toBe(821);
    expect(parseDimension("0")).toBeNull();
    expect(parseDimension("abc")).toBeNull();
    expect(parseDimension("20000")).toBeNull();
  });

  test("normalises token names to custom properties", () => {
    expect(normalizeTokenName("brand-500")).toBe("--brand-500");
    expect(normalizeTokenName("--space_4")).toBe("--space_4");
    expect(normalizeTokenName("--")).toBeNull();
    expect(normalizeTokenName("1bad")).toBeNull();
  });

  test("builds a safe PNG file name and decodes base64", () => {
    expect(downloadFileName("Checkout / Mobile v2", 2)).toBe("checkout-mobile-v2@2x.png");
    expect(downloadFileName("***", 2)).toBe("artboard@2x.png");
    expect(Array.from(base64ToBytes("iVBO"))).toEqual([0x89, 0x50, 0x4e]);
  });
});

const makeComment = (overrides: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(DesignComment)({
    id: "c-1",
    fileId: "file-1",
    artboardId: "ab-1",
    x: 120,
    y: 64,
    body: "Make the total bolder",
    state: { kind: "open" },
    createdAt: at,
    ...overrides,
  });

describe("canvas geometry", () => {
  test("maps screen points into world coordinates", () => {
    expect(screenToWorld({ x: 100, y: 50, zoom: 0.5 }, { x: 300, y: 150 })).toEqual({
      x: 400,
      y: 200,
    });
  });

  test("normalises a drag rect whatever the drag direction", () => {
    expect(normalizeDragRect({ x: 300, y: 200 }, { x: 100, y: 50 })).toEqual({
      x: 100,
      y: 50,
      width: 200,
      height: 150,
    });
  });

  test("draws a frame from a drag and falls back to a desktop frame on a click", () => {
    expect(frameFromDrag({ x: 10.4, y: 20 }, { x: 400.6, y: 320 })).toEqual({
      x: 10,
      y: 20,
      width: 390,
      height: 300,
    });
    expect(frameFromDrag({ x: 40, y: 60 }, { x: 43, y: 61 })).toEqual({
      x: 40,
      y: 60,
      width: 1440,
      height: 900,
    });
  });

  test("fits a single artboard without zooming past 100%", () => {
    const v = computeSingleViewport(
      { x: 2000, y: 0, width: 1440, height: 900 },
      {
        width: 816,
        height: 600,
      },
    );
    expect(v.zoom).toBeCloseTo(720 / 1440, 5);
    expect(screenToWorld(v, { x: 408, y: 300 })).toEqual({ x: 2720, y: 450 });
    expect(
      computeSingleViewport(
        { x: 0, y: 0, width: 100, height: 100 },
        {
          width: 800,
          height: 600,
        },
      ).zoom,
    ).toBe(1);
  });

  test("steps through artboards and wraps at either end", () => {
    const artboards = [makeArtboard(), makeArtboard({ id: "ab-2" }), makeArtboard({ id: "ab-3" })];
    expect(stepArtboardId(artboards, artboards[0]!.id, 1)).toBe(artboards[1]!.id);
    expect(stepArtboardId(artboards, artboards[0]!.id, -1)).toBe(artboards[2]!.id);
    expect(stepArtboardId(artboards, null, 1)).toBe(artboards[0]!.id);
    expect(stepArtboardId([], null, 1)).toBeNull();
  });

  test("bounds and serialises sketch points", () => {
    const points = [
      { x: 10, y: 40 },
      { x: 30, y: 5 },
      { x: 22.26, y: 18 },
    ];
    expect(boundsOfPoints(points)).toEqual({ x: 10, y: 5, width: 20, height: 35 });
    expect(pointsToPath(points)).toBe("M10 40 L30 5 L22.3 18");
  });
});

describe("comments", () => {
  test("upserts comments for the open file and ignores other files", () => {
    const detail = makeDetail();
    const comment = makeComment();
    const added = upsertComment(detail, comment);
    expect(added.comments).toEqual([comment]);
    const edited = makeComment({ body: "Use the brand blue" });
    expect(upsertComment(added, edited).comments).toEqual([edited]);
    expect(upsertComment(detail, makeComment({ fileId: "file-9" }))).toBe(detail);
  });

  test("removes deleted comments and lists only open ones per artboard", () => {
    const open = makeComment();
    const resolved = makeComment({
      id: "c-2",
      state: { kind: "resolved", resolvedAt: at },
    });
    const elsewhere = makeComment({ id: "c-3", artboardId: "ab-2" });
    const detail = [open, resolved, elsewhere].reduce(upsertComment, makeDetail());
    expect(openCommentsOn(detail.comments ?? [], open.artboardId)).toEqual([open]);
    expect(removeComment(detail, open.id).comments?.map((c): string => c.id)).toEqual([
      "c-2",
      "c-3",
    ]);
  });

  test("prefixes boxed and sketched feedback with the marked area", () => {
    const rect = { x: 12.4, y: 30, width: 200, height: 48.6 };
    expect(composeCommentBody({ kind: "pin" }, "  Tighten spacing ")).toBe("Tighten spacing");
    expect(composeCommentBody({ kind: "box", rect }, "Too loud")).toBe(
      "[Boxed area 12,30 200×49] Too loud",
    );
    expect(composeCommentBody({ kind: "sketch", rect, path: "M0 0" }, "Circle this")).toBe(
      "[Sketched over 12,30 200×49] Circle this",
    );
  });

  test("builds a thread message that points the agent at the comment tools", () => {
    const message = buildCommentThreadMessage({
      fileName: "Checkout redesign",
      artboardName: "Checkout",
      nodeId: "n-total",
      commentId: makeComment().id,
      body: "Make the total bolder\nand larger",
    });
    expect(message).toContain('node n-total on the "Checkout" artboard in "Checkout redesign"');
    expect(message).toContain("> Make the total bolder\n> and larger");
    expect(message).toContain("scuttle_design_list_comments (comment c-1)");
  });
});

describe("nextUntitledName", () => {
  const file = (name: string) =>
    Schema.decodeUnknownSync(DesignFile)({ id: name, name, createdAt: at, updatedAt: at });

  test("numbers new files after existing untitled ones", () => {
    expect(nextUntitledName([])).toBe("Untitled design");
    expect(nextUntitledName([file("Untitled design")])).toBe("Untitled design 2");
    expect(nextUntitledName([file("untitled design"), file("Untitled design 2")])).toBe(
      "Untitled design 3",
    );
  });
});

describe("tools and comment marks", () => {
  test("maps single-key shortcuts to tools, ignoring case", () => {
    expect(toolForKey("v")).toBe("select");
    expect(toolForKey("R")).toBe("rect");
    expect(toolForKey("x")).toBeNull();
  });

  test("reads the marked area back out of a boxed comment", () => {
    const body = composeCommentBody(
      { kind: "box", rect: { x: 12, y: 30, width: 200, height: 48 } },
      "Too loud",
    );
    expect(parseCommentMarkRect(body)).toEqual({ x: 12, y: 30, width: 200, height: 48 });
    expect(stripCommentMark(body)).toBe("Too loud");
    expect(parseCommentMarkRect("Plain note")).toBeNull();
    expect(stripCommentMark("Plain note")).toBe("Plain note");
  });
});

describe("markFromPoints", () => {
  test("boxes the drag for the rectangle tool and bounds the stroke for the pencil", () => {
    const points = [
      { x: 40, y: 10 },
      { x: 12, y: 30 },
      { x: 20, y: 44 },
    ];
    expect(markFromPoints("rect", points)).toEqual({
      kind: "box",
      rect: { x: 20, y: 10, width: 20, height: 34 },
    });
    expect(markFromPoints("pencil", points)).toEqual({
      kind: "sketch",
      rect: { x: 12, y: 10, width: 28, height: 34 },
      path: "M40 10 L12 30 L20 44",
    });
    expect(markFromPoints("pencil", [])).toBeNull();
  });
});
