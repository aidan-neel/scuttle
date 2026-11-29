import { FRAGMENT_SHADER, VERTEX_SHADER } from "@/lib/dither/glsl";
import type { ThresholdMap } from "@/lib/dither/matrices";
import type { Rgb } from "@/lib/dither/color";

export interface HorizonFrame {
  readonly columns: number;
  readonly rows: number;
  readonly time: number;
  readonly revealInstant: boolean;
}

export interface HorizonRenderer {
  readonly kind: "webgl2" | "canvas2d";
  readonly setPalette: (palette: readonly Rgb[]) => void;
  readonly draw: (frame: HorizonFrame) => void;
  readonly dispose: () => void;
}

const compile = (gl: WebGL2RenderingContext, type: GLenum, source: string) => {
  const shader = gl.createShader(type);
  if (!shader) {
    return null;
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
};

const linkProgram = (gl: WebGL2RenderingContext) => {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment) {
    gl.deleteProgram(program);
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
};

const createTexture = (gl: WebGL2RenderingContext, unit: number) => {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
};

export const createWebGL2Renderer = (
  canvas: HTMLCanvasElement,
  map: ThresholdMap,
): HorizonRenderer | null => {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
    preserveDrawingBuffer: true,
    stencil: false,
  });
  if (!gl) {
    return null;
  }
  const program = linkProgram(gl);
  if (!program) {
    return null;
  }
  gl.useProgram(program);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "a_position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const uResolution = uniform("u_resolution");
  const uTime = uniform("u_time");
  const uReveal = uniform("u_revealInstant");
  const uPaletteSize = uniform("u_paletteSize");
  gl.uniform1i(uniform("u_thresholds"), 0);
  gl.uniform1i(uniform("u_palette"), 1);
  gl.uniform1f(uniform("u_matrixSize"), map.size);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const thresholds = createTexture(gl, 0);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.R8,
    map.size,
    map.size,
    0,
    gl.RED,
    gl.UNSIGNED_BYTE,
    Uint8Array.from(map.ranks, (rank) => rank * (256 / map.steps)),
  );
  const palette = createTexture(gl, 1);

  return {
    dispose: () => {
      gl.deleteTexture(thresholds);
      gl.deleteTexture(palette);
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
    draw: ({ columns, rows, time, revealInstant }) => {
      gl.viewport(0, 0, columns, rows);
      gl.uniform2f(uResolution, columns, rows);
      gl.uniform1f(uTime, time);
      gl.uniform1f(uReveal, revealInstant ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    kind: "webgl2",
    setPalette: (colors) => {
      const bytes = new Uint8Array(colors.length * 4);
      for (const [index, [r, g, b]] of colors.entries()) {
        bytes.set([r, g, b, 255], index * 4);
      }
      gl.activeTexture(gl.TEXTURE1);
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
      gl.uniform1f(uPaletteSize, colors.length);
    },
  };
};
