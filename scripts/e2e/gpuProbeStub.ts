/**
 * Headless Chromium rasterizes in software, so the app turns its transitions off. This stub
 * answers the app's renderer probe (the only `failIfMajorPerformanceCaveat` context) the way a GPU
 * machine does, so benches and scenarios run the code path desktop users get. Every other WebGL
 * context stays real, and rasterization itself stays in software.
 */
export const GPU_PROBE_STUB = `(() => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, options, ...rest) {
    if (type !== "webgl" || options?.failIfMajorPerformanceCaveat !== true) {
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
