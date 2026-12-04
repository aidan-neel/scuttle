import type { ThresholdMap } from "@/lib/dither/matrices";
import type { Rgba } from "@/lib/dither/tokens";
import { thresholdBytes } from "@/lib/glyph/mode";
import type { GlyphMode } from "@/lib/glyph/mode";
import { NO_SCRIM } from "@/lib/glyph/palette";
import type { GlyphInkLevels, GlyphScrim } from "@/lib/glyph/palette";
import { compositeShader, fieldShader, VERTEX_SHADER } from "@/lib/glyph/shaders";

export interface GlyphFrame {
  readonly columns: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly time: number;
  readonly seed: number;
}

export interface GlyphRenderer {
  readonly setAtlas: (atlas: HTMLCanvasElement, glyphs: number) => void;
  readonly setMatrix: (map: ThresholdMap) => void;
  readonly setPalette: (colors: readonly Rgba[], ink: GlyphInkLevels) => void;
  readonly setScrim: (scrim: GlyphScrim) => void;
  readonly draw: (frame: GlyphFrame) => void;
  readonly dispose: () => void;
}

const compile = (gl: WebGLRenderingContext, type: GLenum, source: string) => {
  const shader = gl.createShader(type);
  if (!shader) {
    return null;
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    return shader;
  }
  if (!gl.isContextLost()) {
    console.error("[glyph] shader failed to compile", gl.getShaderInfoLog(shader) ?? "");
  }
  gl.deleteShader(shader);

  return null;
};

const link = (gl: WebGLRenderingContext, fragmentSource: string) => {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) {
    return null;
  }

  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, 0, "a_position");
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  return program;
};

const createTexture = (gl: WebGLRenderingContext) => {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  return texture;
};

export const createGlyphRenderer = (
  gl: WebGLRenderingContext,
  field: string,
  mode: GlyphMode,
): GlyphRenderer | null => {
  const fieldProgram = link(gl, fieldShader(field));
  const compositeProgram = link(gl, compositeShader(mode));
  if (!fieldProgram || !compositeProgram) {
    return null;
  }

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const fieldAt = (name: string) => gl.getUniformLocation(fieldProgram, name);
  const compositeAt = (name: string) => gl.getUniformLocation(compositeProgram, name);
  const cells = createTexture(gl);
  const pattern = createTexture(gl);
  const palette = createTexture(gl);
  const framebuffer = gl.createFramebuffer();
  let cellSize = { columns: 0, rows: 0 };
  let glyphs = 1;
  let matrixSize = 1;
  let paletteSize = 2;
  let levels: GlyphInkLevels = { calm: 0, lift: 0, wash: 0 };
  let scrim = NO_SCRIM;

  gl.useProgram(compositeProgram);
  gl.uniform1i(compositeAt("u_cells"), 0);
  gl.uniform1i(compositeAt("u_pattern"), 1);
  gl.uniform1i(compositeAt("u_palette"), 2);

  const resizeCells = (columns: number, rows: number) => {
    if (cellSize.columns === columns && cellSize.rows === rows) {
      return;
    }
    cellSize = { columns, rows };
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, cells);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, columns, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cells, 0);
  };

  return {
    dispose: () => {
      gl.deleteTexture(cells);
      gl.deleteTexture(pattern);
      gl.deleteTexture(palette);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(fieldProgram);
      gl.deleteProgram(compositeProgram);
    },
    draw: ({ columns, rows, cellWidth, cellHeight, time, seed }) => {
      resizeCells(columns, rows);

      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.viewport(0, 0, columns, rows);
      gl.useProgram(fieldProgram);
      gl.uniform2f(fieldAt("u_grid"), columns, rows);
      gl.uniform1f(fieldAt("u_aspect"), (columns * cellWidth) / (rows * cellHeight));
      gl.uniform1f(fieldAt("u_time"), time);
      gl.uniform1f(fieldAt("u_seed"), seed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, columns * cellWidth, rows * cellHeight);
      gl.useProgram(compositeProgram);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cells);
      gl.uniform2f(compositeAt("u_grid"), columns, rows);
      gl.uniform2f(compositeAt("u_cellPx"), cellWidth, cellHeight);
      gl.uniform1f(compositeAt("u_glyphs"), glyphs);
      gl.uniform1f(compositeAt("u_matrixSize"), matrixSize);
      gl.uniform1f(compositeAt("u_paletteSize"), paletteSize);
      gl.uniform1f(compositeAt("u_wash"), levels.wash);
      gl.uniform1f(compositeAt("u_lift"), levels.lift);
      gl.uniform1f(compositeAt("u_calm"), levels.calm);
      gl.uniform3f(compositeAt("u_scrim"), scrim.width, scrim.height, scrim.strength);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    setAtlas: (image, count) => {
      glyphs = count;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, pattern);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    },
    setMatrix: (map) => {
      matrixSize = map.size;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, pattern);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.LUMINANCE,
        map.size,
        map.size,
        0,
        gl.LUMINANCE,
        gl.UNSIGNED_BYTE,
        thresholdBytes(map),
      );
    },
    setPalette: (colors, nextLevels) => {
      paletteSize = colors.length;
      levels = nextLevels;
      const bytes = new Uint8Array(colors.length * 4);
      for (const [index, color] of colors.entries()) {
        bytes.set(
          color.map((channel) => Math.round(channel * 255)),
          index * 4,
        );
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, palette);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        colors.length,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bytes,
      );
    },
    setScrim: (next) => {
      scrim = next;
    },
  };
};
