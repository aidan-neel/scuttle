/**
 * Headless Chromium rasterizes in software, so the app turns its transitions off. This stub
 * answers only the renderer probe. Shader canvases also request failIfMajorPerformanceCaveat
 * alongside their drawing options and need a real WebGL context.
 */
export const GPU_PROBE_STUB = `(() => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, options, ...rest) {
    if ((type !== "webgl2" && type !== "webgl") ||
        options?.failIfMajorPerformanceCaveat !== true || Object.keys(options).length !== 1) {
      return real.call(this, type, options, ...rest);
    }
    return {
      getExtension: (name) =>
        name === "WEBGL_debug_renderer_info"
          ? { UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }
          : name === "WEBGL_lose_context"
            ? { loseContext() {} }
            : null,
      getParameter: (param) => (param === 1 ? "Apple M-series" : "Apple"),
    };
  };
})()`;

// Headless Chromium reports no hover-capable pointer, so `@media (hover: hover)` styles would never apply.
export const MOUSE_POINTER_ARGS = [
  "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
];
