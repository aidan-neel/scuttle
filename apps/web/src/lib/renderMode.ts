const SOFTWARE_RENDERER_RE =
  /swiftshader|llvmpipe|lavapipe|softpipe|swrast|kms_swrast|software|mesa offscreen|basic render driver|warp|vmware|virtualbox/i;

export type RenderMode = "hardware" | "software";

let cachedSoftwareRenderer: boolean | null = null;

function openHardwareProbeContext(
  canvas: HTMLCanvasElement,
): WebGL2RenderingContext | WebGLRenderingContext | null {
  const attrs: WebGLContextAttributes = { failIfMajorPerformanceCaveat: true };
  return canvas.getContext("webgl2", attrs) ?? canvas.getContext("webgl", attrs);
}

export function detectSoftwareRenderer(): boolean {
  if (cachedSoftwareRenderer !== null) {
    return cachedSoftwareRenderer;
  }
  if (typeof document === "undefined") {
    return false;
  }

  const canvas = document.createElement("canvas");
  const gl = openHardwareProbeContext(canvas);
  if (!gl) {
    cachedSoftwareRenderer = true;
    return true;
  }

  let software = false;
  const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
  if (debugInfo) {
    const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
    const vendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
    const info = `${typeof renderer === "string" ? renderer : ""} ${typeof vendor === "string" ? vendor : ""}`;
    software = SOFTWARE_RENDERER_RE.test(info);
  }

  gl.getExtension("WEBGL_lose_context")?.loseContext();
  cachedSoftwareRenderer = software;
  return software;
}

export function detectRenderMode(): RenderMode {
  return detectSoftwareRenderer() ? "software" : "hardware";
}

export function isSoftwareRenderer(): boolean {
  return detectSoftwareRenderer();
}

export function initRenderMode(): void {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.dataset.render = detectRenderMode();
}

export function resetRenderModeCache(): void {
  cachedSoftwareRenderer = null;
}
