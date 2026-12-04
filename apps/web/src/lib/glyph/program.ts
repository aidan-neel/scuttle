import type { Rgba } from "@/lib/dither/tokens";

const PRECISION = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const fieldShader = (field: string) => `${PRECISION}
uniform vec2 u_grid;
uniform float u_aspect;
uniform float u_time;
uniform float u_seed;
${field}
void main() {
  vec2 uv = gl_FragCoord.xy / u_grid;
  gl_FragColor = vec4(clamp(field(uv, u_aspect, u_time), 0.0, 1.0), 1.0);
}
`;

// Each cell picks a glyph by tone, with a stable per-cell jitter so tones
// between two glyphs dither instead of banding. Near-empty cells skip the
// jitter so blank sky stays blank. Paper stays transparent.
const COMPOSITE_SHADER = `${PRECISION}
uniform sampler2D u_cells;
uniform sampler2D u_atlas;
uniform sampler2D u_palette;
uniform vec2 u_grid;
uniform vec2 u_cellPx;
uniform float u_glyphs;
uniform float u_paletteSize;

float glyph_jitter(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}

vec4 glyph_entry(float index) {
  return texture2D(u_palette, vec2((index + 0.5) / u_paletteSize, 0.5));
}

void main() {
  vec2 scaled = gl_FragCoord.xy / u_cellPx;
  vec2 cell = floor(scaled);
  vec2 local = scaled - cell;
  vec3 value = texture2D(u_cells, (cell + 0.5) / u_grid).rgb;

  float top = u_glyphs - 1.0;
  float lifted = value.x * top;
  float index = clamp(floor(lifted + glyph_jitter(cell) * smoothstep(0.4, 1.4, lifted)), 0.0, top);
  float cover = texture2D(u_atlas, vec2((index + local.x) / u_glyphs, 1.0 - local.y)).a;

  float last = u_paletteSize - 2.0;
  float shade = value.y * last;
  float lower = min(floor(shade), last);
  vec4 ink = mix(glyph_entry(lower), glyph_entry(min(lower + 1.0, last)), shade - lower);
  vec4 color = mix(ink, glyph_entry(u_paletteSize - 1.0), value.z);
  float alpha = cover * color.a;
  gl_FragColor = vec4(color.rgb * alpha, alpha);
}
`;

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
  readonly setPalette: (colors: readonly Rgba[]) => void;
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
): GlyphRenderer | null => {
  const fieldProgram = link(gl, fieldShader(field));
  const compositeProgram = link(gl, COMPOSITE_SHADER);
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
  const atlas = createTexture(gl);
  const palette = createTexture(gl);
  const framebuffer = gl.createFramebuffer();
  let cellSize = { columns: 0, rows: 0 };
  let glyphs = 1;
  let paletteSize = 2;

  gl.useProgram(compositeProgram);
  gl.uniform1i(compositeAt("u_cells"), 0);
  gl.uniform1i(compositeAt("u_atlas"), 1);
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
      gl.deleteTexture(atlas);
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
      gl.uniform1f(compositeAt("u_paletteSize"), paletteSize);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    setAtlas: (image, count) => {
      glyphs = count;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    },
    setPalette: (colors) => {
      paletteSize = colors.length;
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
  };
};
