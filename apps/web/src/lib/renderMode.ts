import { useSyncExternalStore } from "react";

const SOFTWARE_RENDERER_RE =
  /swiftshader|llvmpipe|lavapipe|softpipe|swrast|kms_swrast|software|mesa offscreen|basic render driver|warp|vmware|virtualbox/i;

export type RenderMode = "hardware" | "software";

let cachedSoftwareRenderer: boolean | null = null;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

function openHardwareProbeContext(
  canvas: HTMLCanvasElement,
): WebGL2RenderingContext | WebGLRenderingContext | null {
  const attrs: WebGLContextAttributes = { failIfMajorPerformanceCaveat: true };
  return canvas.getContext("webgl2", attrs) ?? canvas.getContext("webgl", attrs);
}

function probeSoftwareRenderer(): boolean {
  const canvas = document.createElement("canvas");
  const gl = openHardwareProbeContext(canvas);
  if (!gl || gl.isContextLost?.()) return true;

  try {
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    if (!debugInfo) return false;
    const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
    const vendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
    const info = `${typeof renderer === "string" ? renderer : ""} ${typeof vendor === "string" ? vendor : ""}`;
    return SOFTWARE_RENDERER_RE.test(info);
  } finally {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export function detectSoftwareRenderer(): boolean {
  if (cachedSoftwareRenderer !== null) return cachedSoftwareRenderer;
  if (typeof document === "undefined") return false;
  try {
    cachedSoftwareRenderer = probeSoftwareRenderer();
  } catch {
    cachedSoftwareRenderer = true;
  }
  return cachedSoftwareRenderer;
}

export function detectRenderMode(): RenderMode {
  return detectSoftwareRenderer() ? "software" : "hardware";
}

export function isSoftwareRenderer(): boolean {
  return cachedSoftwareRenderer ?? typeof document !== "undefined";
}

export function initRenderMode(): void {
  if (typeof document === "undefined") {
    return;
  }
  const mode = detectRenderMode();
  document.documentElement.dataset.render = mode;
  notify();
}

/** The detected renderer, or `null` until detection has run. Never opens a WebGL context. */
export function getRenderMode(): RenderMode | null {
  if (cachedSoftwareRenderer === null) return null;
  return cachedSoftwareRenderer ? "software" : "hardware";
}

const subscribeToRenderMode = (onChange: () => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};

/** Reads the detected renderer without probing, and re-renders once detection lands. */
export const useRenderMode = (): RenderMode | null =>
  useSyncExternalStore(subscribeToRenderMode, getRenderMode, () => null);

/** Keep motion off until the idle probe confirms hardware acceleration. */
export const useSoftwareRenderer = () =>
  useSyncExternalStore(subscribeToRenderMode, isSoftwareRenderer, () => false);

/**
 * Runs `initRenderMode` after the first paint when the main thread is idle, so creating the
 * probe context never blocks first render. Falls back to a short timer without idle callbacks.
 */
export function scheduleRenderModeDetection(): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => undefined;
  if (cachedSoftwareRenderer !== null) return () => undefined;

  let cancelled = false;
  let idle: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = () => {
    if (!cancelled) initRenderMode();
  };
  const frame = requestAnimationFrame(() => {
    if (typeof window.requestIdleCallback === "function") {
      idle = window.requestIdleCallback(run, { timeout: 1200 });
    } else {
      timer = setTimeout(run, 200);
    }
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
    if (idle !== null) window.cancelIdleCallback(idle);
    if (timer !== null) clearTimeout(timer);
  };
}

export function resetRenderModeCache(): void {
  cachedSoftwareRenderer = null;
}
