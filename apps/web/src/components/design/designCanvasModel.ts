import type {
  DesignArtboard,
  DesignComment,
  DesignFile,
  DesignFileDetail,
  DesignPage,
  DesignToken,
} from "@scuttle/contracts";
import type {
  DesignArtboardId,
  DesignCommentId,
  DesignFileId,
  DesignPageId,
} from "@scuttle/shared/ids";

export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect extends Point, Size {}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
const FIT_PADDING = 96;
export const DEFAULT_VIEWPORT: Viewport = { x: FIT_PADDING, y: FIT_PADDING, zoom: 1 };
const ZOOM_STEPS = [0.05, 0.1, 0.25, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

export interface ArtboardPreset {
  readonly id: "desktop" | "mobile" | "tablet" | "card";
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export const ARTBOARD_PRESETS: ReadonlyArray<ArtboardPreset> = [
  { id: "desktop", label: "Desktop", width: 1440, height: 900 },
  { id: "mobile", label: "Mobile", width: 390, height: 844 },
  { id: "tablet", label: "Tablet", width: 820, height: 1180 },
  { id: "card", label: "Card", width: 480, height: 360 },
];

export const clampZoom = (zoom: number): number =>
  Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) : 1;

export const formatZoom = (zoom: number): string => `${Math.round(zoom * 100)}%`;

export const zoomAroundPoint = (viewport: Viewport, nextZoom: number, point: Point): Viewport => {
  const zoom = clampZoom(nextZoom);
  const worldX = (point.x - viewport.x) / viewport.zoom;
  const worldY = (point.y - viewport.y) / viewport.zoom;
  return { x: point.x - worldX * zoom, y: point.y - worldY * zoom, zoom };
};

export const stepZoom = (zoom: number, direction: "in" | "out"): number => {
  const next =
    direction === "in"
      ? ZOOM_STEPS.find((step) => step > zoom + 0.001)
      : ZOOM_STEPS.toReversed().find((step) => step < zoom - 0.001);
  return next ?? clampZoom(zoom);
};

export const wheelZoomFactor = (deltaY: number, deltaMode: number): number => {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-40, Math.min(40, pixels)) * 0.01);
};

export const panBy = (viewport: Viewport, dx: number, dy: number): Viewport => ({
  ...viewport,
  x: viewport.x + dx,
  y: viewport.y + dy,
});

const boundsOf = (rects: ReadonlyArray<Rect>): Rect | null => {
  if (rects.length === 0) return null;
  const minX = Math.min(...rects.map((r) => r.x));
  const minY = Math.min(...rects.map((r) => r.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.width));
  const maxY = Math.max(...rects.map((r) => r.y + r.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
};

export const computeFitViewport = (
  rects: ReadonlyArray<Rect>,
  size: Size,
  padding = FIT_PADDING,
  maxZoom = 1,
): Viewport => {
  const bounds = boundsOf(rects);
  if (bounds === null || size.width <= 0 || size.height <= 0) return DEFAULT_VIEWPORT;
  const availW = Math.max(1, size.width - padding * 2);
  const availH = Math.max(1, size.height - padding * 2);
  const zoom = clampZoom(
    Math.min(availW / Math.max(1, bounds.width), availH / Math.max(1, bounds.height), maxZoom),
  );
  return {
    x: (size.width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (size.height - bounds.height * zoom) / 2 - bounds.y * zoom,
    zoom,
  };
};

export const parseDimension = (text: string): number | null => {
  const value = Number(text.trim());
  if (!Number.isFinite(value) || value < 1 || value > 10_000) return null;
  return Math.round(value);
};

export const normalizeTokenName = (name: string): string | null => {
  const trimmed = name.trim();
  if (!/^(--)?[A-Za-z_][\w-]*$/.test(trimmed)) return null;
  return trimmed.startsWith("--") ? trimmed : `--${trimmed}`;
};

const cssValue = (value: string): string => value.replace(/[<>{};]/g, "").trim();
const cssBlock = (css: string): string => css.replace(/<\/(style)/gi, "<\\/$1");

const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline' https: data:; img-src https: data: blob:; font-src https: data:; media-src https: data: blob:; base-uri 'none'; form-action 'none'";

export const buildPreviewSrcDoc = (
  artboard: Pick<DesignArtboard, "height" | "fitContent" | "background" | "html" | "css">,
  tokens: ReadonlyArray<DesignToken>,
): string => {
  const vars = tokens
    .flatMap((token) => {
      const name = normalizeTokenName(token.name);
      const value = cssValue(token.value);
      return name !== null && value.length > 0 ? [`${name}: ${value};`] : [];
    })
    .join(" ");
  const height = artboard.fitContent ? "" : `height: ${artboard.height}px;`;
  const background = cssValue(artboard.background) || "transparent";
  const css = [
    vars ? `:root { ${vars} }` : "",
    "*,*::before,*::after{box-sizing:border-box}",
    `html{overflow:hidden}html,body{margin:0;padding:0;width:100%;${height}}`,
    `body{background: ${background}; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}`,
    cssBlock(artboard.css),
  ]
    .filter((part) => part.length > 0)
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><style>\n${css}\n</style></head><body>\n${artboard.html}\n</body></html>`;
};

export const sortFilesByRecent = (files: ReadonlyArray<DesignFile>): ReadonlyArray<DesignFile> =>
  files.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));

export const upsertFile = (
  files: ReadonlyArray<DesignFile>,
  file: DesignFile,
): ReadonlyArray<DesignFile> => sortFilesByRecent([...files.filter((f) => f.id !== file.id), file]);

export const removeFile = (
  files: ReadonlyArray<DesignFile>,
  fileId: DesignFileId,
): ReadonlyArray<DesignFile> => files.filter((f) => f.id !== fileId);

export const pickActiveFile = (
  files: ReadonlyArray<DesignFile>,
  preferredId: string | null,
): DesignFile | null => files.find((f) => f.id === preferredId) ?? files[0] ?? null;

export const pickActivePage = (
  detail: DesignFileDetail,
  preferredId: string | null,
): DesignPage | null =>
  detail.pages.find((p) => p.id === preferredId) ??
  detail.pages.find((p) => p.id === detail.selection?.pageId) ??
  detail.pages[0] ??
  null;

export const upsertArtboard = (
  detail: DesignFileDetail,
  artboard: DesignArtboard,
): DesignFileDetail => {
  if (artboard.fileId !== detail.file.id) return detail;
  const exists = detail.artboards.some((a) => a.id === artboard.id);
  return {
    ...detail,
    artboards: exists
      ? detail.artboards.map((a) => (a.id === artboard.id ? artboard : a))
      : [...detail.artboards, artboard],
  };
};

export const removeArtboard = (
  detail: DesignFileDetail,
  artboardId: DesignArtboardId,
): DesignFileDetail => ({
  ...detail,
  artboards: detail.artboards.filter((a) => a.id !== artboardId),
});

export const artboardsOnPage = (
  detail: DesignFileDetail,
  pageId: DesignPageId | null,
): ReadonlyArray<DesignArtboard> => detail.artboards.filter((a) => a.pageId === pageId);

export const downloadFileName = (name: string, scale: number): string => {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "artboard"}@${scale}x.png`;
};

export const base64ToBytes = (base64: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

export type DesignViewMode = "grid" | "single";

export const ZOOM_PRESETS: ReadonlyArray<number> = [0.25, 0.5, 1, 2];
const SINGLE_PADDING = 48;
const MIN_FRAME_SIZE = 8;
const DEFAULT_FRAME: Size = { width: 1440, height: 900 };

export const screenToWorld = (viewport: Viewport, point: Point): Point => ({
  x: (point.x - viewport.x) / viewport.zoom,
  y: (point.y - viewport.y) / viewport.zoom,
});

export const normalizeDragRect = (start: Point, end: Point): Rect => ({
  x: Math.min(start.x, end.x),
  y: Math.min(start.y, end.y),
  width: Math.abs(end.x - start.x),
  height: Math.abs(end.y - start.y),
});

export const frameFromDrag = (start: Point, end: Point): Rect => {
  const rect = normalizeDragRect(start, end);
  const sized =
    rect.width >= MIN_FRAME_SIZE && rect.height >= MIN_FRAME_SIZE
      ? rect
      : { x: start.x, y: start.y, ...DEFAULT_FRAME };
  return {
    x: Math.round(sized.x),
    y: Math.round(sized.y),
    width: Math.round(sized.width),
    height: Math.round(sized.height),
  };
};

export const computeSingleViewport = (artboard: Rect, size: Size): Viewport =>
  computeFitViewport([artboard], size, SINGLE_PADDING, 1);

export const stepArtboardId = (
  artboards: ReadonlyArray<DesignArtboard>,
  currentId: DesignArtboardId | null,
  direction: 1 | -1,
): DesignArtboardId | null => {
  if (artboards.length === 0) return null;
  const index = artboards.findIndex((a) => a.id === currentId);
  if (index === -1) return artboards[0]?.id ?? null;
  const next = (index + direction + artboards.length) % artboards.length;
  return artboards[next]?.id ?? null;
};

export const upsertComment = (
  detail: DesignFileDetail,
  comment: DesignComment,
): DesignFileDetail => {
  if (comment.fileId !== detail.file.id) return detail;
  const comments = detail.comments ?? [];
  const exists = comments.some((c) => c.id === comment.id);
  return {
    ...detail,
    comments: exists
      ? comments.map((c) => (c.id === comment.id ? comment : c))
      : [...comments, comment],
  };
};

export const removeComment = (
  detail: DesignFileDetail,
  commentId: DesignCommentId,
): DesignFileDetail => ({
  ...detail,
  comments: (detail.comments ?? []).filter((c) => c.id !== commentId),
});

export const openCommentsOn = (
  comments: ReadonlyArray<DesignComment>,
  artboardId: DesignArtboardId,
): ReadonlyArray<DesignComment> =>
  comments.filter((c) => c.artboardId === artboardId && c.state.kind === "open");

export const nextUntitledName = (files: ReadonlyArray<DesignFile>): string => {
  const taken = new Set(files.map((f) => f.name.trim().toLowerCase()));
  if (!taken.has("untitled design")) return "Untitled design";
  let n = 2;
  while (taken.has(`untitled design ${n}`)) n += 1;
  return `Untitled design ${n}`;
};

export type CommentMark =
  | { readonly kind: "pin" }
  | { readonly kind: "box"; readonly rect: Rect }
  | { readonly kind: "sketch"; readonly rect: Rect; readonly path: string };

const describeRect = (rect: Rect): string =>
  `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}×${Math.round(rect.height)}`;

export const composeCommentBody = (mark: CommentMark, text: string): string => {
  const trimmed = text.trim();
  if (mark.kind === "box") return `[Boxed area ${describeRect(mark.rect)}] ${trimmed}`;
  if (mark.kind === "sketch") return `[Sketched over ${describeRect(mark.rect)}] ${trimmed}`;
  return trimmed;
};

export const boundsOfPoints = (points: ReadonlyArray<Point>): Rect =>
  boundsOf(points.map((p) => ({ ...p, width: 0, height: 0 }))) ?? {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  };

export const pointsToPath = (points: ReadonlyArray<Point>): string =>
  points
    .map(
      (p, i) => `${i === 0 ? "M" : "L"}${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`,
    )
    .join(" ");

export const buildCommentThreadMessage = (input: {
  readonly fileName: string;
  readonly artboardName: string;
  readonly nodeId: string | null;
  readonly commentId: DesignCommentId;
  readonly body: string;
}): string => {
  const target =
    input.nodeId === null
      ? `the "${input.artboardName}" artboard`
      : `node ${input.nodeId} on the "${input.artboardName}" artboard`;
  return [
    `I left design feedback on ${target} in "${input.fileName}":`,
    "",
    `> ${input.body.replace(/\n/g, "\n> ")}`,
    "",
    `Read it with scuttle_design_list_comments (comment ${input.commentId}), update the design, then resolve the comment with scuttle_design_resolve_comment.`,
  ].join("\n");
};

export type DesignTool =
  | "select"
  | "hand"
  | "text"
  | "frame"
  | "sticky"
  | "pencil"
  | "rect"
  | "comment";

const TOOL_KEYS: Readonly<Record<string, DesignTool>> = {
  v: "select",
  h: "hand",
  t: "text",
  f: "frame",
  s: "sticky",
  p: "pencil",
  r: "rect",
  c: "comment",
};

export const toolForKey = (key: string): DesignTool | null => TOOL_KEYS[key.toLowerCase()] ?? null;

const MARK_PREFIX = /^\[(?:Boxed area|Sketched over) (-?\d+),(-?\d+) (\d+)×(\d+)\] /;

export const parseCommentMarkRect = (body: string): Rect | null => {
  const match = MARK_PREFIX.exec(body);
  if (match === null) return null;
  return {
    x: Number(match[1]),
    y: Number(match[2]),
    width: Number(match[3]),
    height: Number(match[4]),
  };
};

export const stripCommentMark = (body: string): string => body.replace(MARK_PREFIX, "");

export type MarkTool = "pencil" | "rect";

export const markFromPoints = (
  tool: MarkTool,
  points: ReadonlyArray<Point>,
): Exclude<CommentMark, { readonly kind: "pin" }> | null => {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) return null;
  return tool === "rect"
    ? { kind: "box", rect: normalizeDragRect(first, last) }
    : { kind: "sketch", rect: boundsOfPoints(points), path: pointsToPath(points) };
};
