export const GLYPH_CHARSETS = ["ascii", "halftone"] as const;

export type GlyphCharset = (typeof GLYPH_CHARSETS)[number];

export const ASCII_RAMP = " .,:-=+*xo%#@";

const HALFTONE_LEVELS = 11;

const FONT_FAMILY = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace';

export interface CellSize {
  readonly width: number;
  readonly height: number;
}

export const glyphCount = (charset: GlyphCharset): number =>
  charset === "ascii" ? ASCII_RAMP.length : HALFTONE_LEVELS;

export const deviceCellSize = (cssHeight: number, dpr: number): CellSize => {
  const height = Math.max(4, Math.round(cssHeight * dpr));

  return { height, width: Math.max(3, Math.round(height * 0.6)) };
};

export const halftoneRadius = (level: number, cell: CellSize): number => {
  const max = Math.min(cell.width, cell.height) * 0.5;

  return max * Math.sqrt(level / (HALFTONE_LEVELS - 1));
};

export const drawGlyphAtlas = (charset: GlyphCharset, cell: CellSize): HTMLCanvasElement => {
  const count = glyphCount(charset);
  const canvas = document.createElement("canvas");
  canvas.width = count * cell.width;
  canvas.height = cell.height;
  const context = canvas.getContext("2d");
  if (!context) {
    return canvas;
  }

  context.fillStyle = "#fff";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `${Math.round(cell.height * 0.86)}px ${FONT_FAMILY}`;

  for (let index = 0; index < count; index += 1) {
    const centerX = index * cell.width + cell.width / 2;
    const centerY = cell.height / 2;
    if (charset === "ascii") {
      context.fillText(ASCII_RAMP[index] ?? " ", centerX, centerY);
      continue;
    }
    const radius = halftoneRadius(index, cell);
    if (radius < 0.5) {
      continue;
    }
    context.beginPath();
    context.arc(centerX, centerY, radius, 0, Math.PI * 2);
    context.fill();
  }

  return canvas;
};
