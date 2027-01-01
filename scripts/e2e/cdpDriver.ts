import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  CdpBrowserEngine,
  type CdpPageHandle,
} from "../../apps/server/src/services/browser/CdpBrowserEngine.ts";
import { cdpProfiles, cleanupProfiles } from "./cdpProfiles.ts";
import { findChromiumExecutable } from "../../apps/server/src/services/browser/findChromium.ts";
import { type Diagnostics, recordDiagnostics } from "./cdpDiagnostics.ts";
import { asArray, asBoolean, asNumber, asRecord, asRect, type Rect } from "./json.ts";
import { type AuthGateSeed, seedAuthGate } from "./authGateSeed.ts";
import type { Harness } from "./harness.ts";
import { MOUSE_POINTER_ARGS } from "./gpuProbeStub.ts";

type MouseButton = "left" | "right" | "middle";
interface RectSamples {
  readonly samples: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly maxStepY: number;
  readonly maxStepHeight: number;
  readonly distinctHeights: number;
  readonly bottomDrift: number;
}

const KEYS: Readonly<Record<string, { code: string; keyCode: number; text?: string }>> = {
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  F10: { code: "F10", keyCode: 121 },
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Escape: { code: "Escape", keyCode: 27 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Tab: { code: "Tab", keyCode: 9 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
};

const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const;
export type Modifier = keyof typeof MODIFIER_BITS;

const BUTTON_BITS: Record<MouseButton, number> = { left: 1, right: 2, middle: 4 };

const LAYOUT_SHIFT_PROBE = `(() => {
  window.__e2eLayoutShift = 0;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) window.__e2eLayoutShift += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch {}
})();`;

export type { ConsoleEntry, Diagnostics, NetworkFailure } from "./cdpDiagnostics.ts";

const js = (value: unknown) => JSON.stringify(value);

export class Page {
  readonly diagnostics: Diagnostics = {
    console: [],
    pageErrors: [],
    network: [],
    webSockets: { opened: [], closed: [], framesIn: 0, framesOut: 0 },
  };
  private pickCounter = 0;

  constructor(private readonly handle: CdpPageHandle) {
    recordDiagnostics(handle.cdp, this.diagnostics);
  }

  static async attach(handle: CdpPageHandle): Promise<Page> {
    const page = new Page(handle);
    await handle.cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: LAYOUT_SHIFT_PROBE });
    return page;
  }

  clearDiagnostics() {
    this.diagnostics.console.length = 0;
    this.diagnostics.pageErrors.length = 0;
    this.diagnostics.network.length = 0;
  }

  consoleErrors(): ReadonlyArray<string> {
    return [
      ...this.diagnostics.console.filter((entry) => entry.level === "error").map((e) => e.text),
      ...this.diagnostics.pageErrors,
    ];
  }

  // A background tab produces no frames, so menus and animations stall until it is in front.
  async bringToFront() {
    await this.handle.cdp.send("Page.bringToFront");
  }

  async addInitScript(source: string) {
    await this.handle.cdp.send("Page.addScriptToEvaluateOnNewDocument", { source });
  }

  async goto(url: string) {
    await this.handle.navigate(url, 30_000);
    await this.waitFor("document.readyState === 'complete'", 15_000);
  }

  eval(expression: string): Promise<unknown> {
    return this.handle.evaluate<unknown>(expression);
  }

  async waitFor(expression: string, timeoutMs = 10_000, intervalMs = 50): Promise<unknown> {
    const deadline = Date.now() + timeoutMs;
    let lastError = "";
    while (Date.now() < deadline) {
      try {
        const value = await this.eval(expression);
        if (
          value !== null &&
          value !== undefined &&
          value !== false &&
          value !== 0 &&
          value !== ""
        ) {
          return value;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
      await Bun.sleep(intervalMs);
    }
    throw new Error(
      `waitFor timed out (${timeoutMs}ms): ${expression}${lastError ? ` (${lastError})` : ""}`,
    );
  }

  waitForSelector(selector: string, timeoutMs = 10_000) {
    return this.waitFor(`document.querySelector(${js(selector)}) !== null`, timeoutMs);
  }

  async waitForGone(selector: string, timeoutMs = 10_000) {
    await this.waitFor(`document.querySelector(${js(selector)}) === null`, timeoutMs);
  }

  async count(selector: string): Promise<number> {
    return asNumber(await this.eval(`document.querySelectorAll(${js(selector)}).length`), "count");
  }

  async exists(selector: string): Promise<boolean> {
    return (await this.count(selector)) > 0;
  }

  async pick(
    selector: string,
    filter: { readonly text?: string; readonly exact?: boolean; readonly nth?: number } = {},
  ): Promise<string | null> {
    this.pickCounter += 1;
    const id = `p${this.pickCounter}`;
    const found = await this.eval(`(() => {
      const want = ${js(filter.text ?? null)};
      const exact = ${js(filter.exact ?? false)};
      const hits = [...document.querySelectorAll(${js(selector)})].filter((el) => {
        if (want === null) return true;
        const text = (el.textContent ?? "").trim();
        const label = el.getAttribute("aria-label") ?? "";
        return exact ? text === want || label === want : text.includes(want) || label.includes(want);
      });
      const matches = want === null ? hits : hits.filter((el) => !hits.some((other) => other !== el && el.contains(other)));
      const el = matches[${js(filter.nth ?? 0)}];
      if (!el) return false;
      el.setAttribute("data-e2e-pick", ${js(id)});
      return true;
    })()`);
    return asBoolean(found, "pick") ? `[data-e2e-pick="${id}"]` : null;
  }

  async rect(selector: string): Promise<Rect | null> {
    const value = await this.eval(`(() => {
      const el = document.querySelector(${js(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
    return value === null ? null : asRect(value, `rect(${selector})`);
  }

  async rects(selector: string): Promise<ReadonlyArray<Rect>> {
    const value = await this.eval(`[...document.querySelectorAll(${js(selector)})].map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })`);
    return asArray(value, "rects").map((item, i) => asRect(item, `rects[${i}]`));
  }

  async text(selector: string): Promise<string | null> {
    const value = await this.eval(`document.querySelector(${js(selector)})?.textContent ?? null`);
    return typeof value === "string" ? value : null;
  }

  async style(selector: string, props: ReadonlyArray<string>): Promise<Record<string, string>> {
    const value = await this.eval(`(() => {
      const el = document.querySelector(${js(selector)});
      if (!el) return {};
      const cs = getComputedStyle(el);
      return Object.fromEntries(${js(props)}.map((p) => [p, cs.getPropertyValue(p)]));
    })()`);
    const record = asRecord(value, "style");
    return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, String(v)]));
  }

  private async center(selector: string): Promise<{ x: number; y: number }> {
    await this.eval(
      `document.querySelector(${js(selector)})?.scrollIntoView({ block: "nearest", inline: "nearest" })`,
    );
    const rect = await this.rect(selector);
    if (rect === null) throw new Error(`Element not found: ${selector}`);
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }

  async mouse(x: number, y: number, button: MouseButton = "left", clickCount = 1) {
    const cdp = this.handle.cdp;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    const base = { x, y, button, clickCount };
    await cdp.send("Input.dispatchMouseEvent", {
      ...base,
      type: "mousePressed",
      buttons: BUTTON_BITS[button],
    });
    await cdp.send("Input.dispatchMouseEvent", { ...base, type: "mouseReleased", buttons: 0 });
  }

  async drag(from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) {
    const cdp = this.handle.cdp;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...from });
    await cdp.send("Input.dispatchMouseEvent", {
      ...from,
      type: "mousePressed",
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    for (let step = 1; step <= steps; step++) {
      const x = from.x + ((to.x - from.x) * step) / steps;
      const y = from.y + ((to.y - from.y) * step) / steps;
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x,
        y,
        button: "left",
        buttons: 1,
      });
    }
    await cdp.send("Input.dispatchMouseEvent", {
      ...to,
      type: "mouseReleased",
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
  }

  async click(selector: string, button: MouseButton = "left") {
    const { x, y } = await this.center(selector);
    await this.mouse(x, y, button);
  }

  async domClick(selector: string) {
    await this.eval(`document.querySelector(${js(selector)})?.click()`);
  }

  async hover(selector: string) {
    const { x, y } = await this.center(selector);
    await this.handle.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  }

  async moveAway() {
    await this.handle.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  }

  async focus(selector: string) {
    await this.eval(`document.querySelector(${js(selector)})?.focus()`);
  }

  async type(text: string) {
    await this.handle.cdp.send("Input.insertText", { text });
  }

  async selectAll() {
    if (process.platform !== "darwin") return this.press("a", ["Control"]);

    await this.handle.cdp.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      commands: ["selectAll"],
    });
  }

  async shortcut(key: string) {
    await this.press(key, [process.platform === "darwin" ? "Meta" : "Control"]);
  }

  async press(key: string, modifiers: ReadonlyArray<Modifier> = []) {
    const def = KEYS[key];
    const bits = modifiers.reduce((sum, mod) => sum + MODIFIER_BITS[mod], 0);
    const code = def?.code ?? (key.length === 1 ? `Key${key.toUpperCase()}` : key);
    const keyCode = def?.keyCode ?? key.toUpperCase().charCodeAt(0);
    const text =
      bits & (MODIFIER_BITS.Control | MODIFIER_BITS.Meta)
        ? undefined
        : (def?.text ?? (key.length === 1 ? key : undefined));
    const event = {
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers: bits,
    };
    await this.handle.cdp.send("Input.dispatchKeyEvent", {
      ...event,
      type: text === undefined ? "rawKeyDown" : "keyDown",
      ...(text === undefined ? {} : { text, unmodifiedText: text }),
    });
    await this.handle.cdp.send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  }

  async scrollBy(selector: string, deltaY: number) {
    const { x, y } = await this.center(selector);
    await this.handle.cdp.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY,
    });
  }

  async resize(width: number, height: number, deviceScaleFactor = 1) {
    await this.handle.resize(width, height, false, deviceScaleFactor);
  }

  async emulatePhone(width: number, height: number) {
    await this.handle.resize(width, height, true, 1);
    await this.handle.cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  }

  async emulateReducedMotion(reduce: boolean) {
    await this.handle.cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }],
    });
  }

  async layoutShiftScore(): Promise<number> {
    const value = await this.eval("window.__e2eLayoutShift ?? 0");
    return typeof value === "number" ? value : 0;
  }

  async sampleRect(
    selector: string,
    durationMs: number,
    during?: () => Promise<void>,
  ): Promise<RectSamples> {
    this.pickCounter += 1;
    const key = `__e2eRect${this.pickCounter}`;
    await this.eval(`(() => {
      const samples = [];
      window[${js(key)}] = samples;
      const until = performance.now() + ${durationMs};
      const tick = () => {
        const el = document.querySelector(${js(selector)});
        if (el) { const r = el.getBoundingClientRect(); if (r.height >= 1) samples.push([r.y, r.height]); }
        if (performance.now() < until) requestAnimationFrame(tick);
      };
      tick();
    })()`);
    if (during) await during();
    await Bun.sleep(durationMs + 50);
    const value = asArray(await this.eval(`window[${js(key)}] ?? []`), "samples");
    const pairs = value.map((item, i) =>
      asArray(item, `samples[${i}]`).map((n) => asNumber(n, "sample")),
    );
    const ys = pairs.map((p) => p[0] ?? 0);
    const hs = pairs.map((p) => p[1] ?? 0);
    const bottoms = pairs.map((p) => (p[0] ?? 0) + (p[1] ?? 0));
    const maxStep = (values: ReadonlyArray<number>) =>
      values.reduce(
        (max, value, i) =>
          i === 0 ? 0 : Math.max(max, Math.abs(value - (values[i - 1] ?? value))),
        0,
      );
    return {
      samples: pairs.length,
      minY: pairs.length > 0 ? Math.min(...ys) : 0,
      maxY: pairs.length > 0 ? Math.max(...ys) : 0,
      minHeight: pairs.length > 0 ? Math.min(...hs) : 0,
      maxHeight: pairs.length > 0 ? Math.max(...hs) : 0,
      maxStepY: maxStep(ys),
      maxStepHeight: maxStep(hs),
      distinctHeights: new Set(hs.map((h) => Math.round(h))).size,
      bottomDrift: pairs.length > 0 ? Math.max(...bottoms) - Math.min(...bottoms) : 0,
    };
  }

  /** Cumulative main-thread seconds by kind (ScriptDuration, LayoutDuration, RecalcStyleDuration, TaskDuration). */
  async cpuSeconds(): Promise<ReadonlyMap<string, number>> {
    await this.handle.cdp.send("Performance.enable");
    const { metrics } = await this.handle.cdp.send("Performance.getMetrics");
    const seconds = new Map<string, number>();
    for (const metric of Array.isArray(metrics) ? metrics : []) {
      const { name, value } = asRecord(metric, "metric");
      if (typeof name === "string" && typeof value === "number") seconds.set(name, value);
    }
    return seconds;
  }

  async startCpuProfile() {
    await this.handle.cdp.send("Profiler.enable");
    await this.handle.cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await this.handle.cdp.send("Profiler.start");
  }

  async stopCpuProfile(path: string) {
    const { profile } = await this.handle.cdp.send("Profiler.stop", undefined, 60_000);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    await Bun.write(path, JSON.stringify(profile));
  }

  async screenshot(path: string) {
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    const bytes = await this.handle.screenshot();
    await Bun.write(path, bytes);
    return path;
  }

  /** A zoomed capture of one region of the page, in CSS pixels. */
  async screenshotClip(
    path: string,
    clip: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    },
    scale: number,
  ) {
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    const { data } = await this.handle.cdp.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      clip: { ...clip, scale },
    });
    await Bun.write(path, Buffer.from(data, "base64"));
    return path;
  }

  async close() {
    await this.handle.close();
  }
}

export type BrowserSession = Pick<Harness, "serverUrl" | "sessionCookie">;

export const setSessionCookie = async (
  cdp: CdpPageHandle["cdp"],
  { serverUrl, sessionCookie }: BrowserSession,
) => {
  if (sessionCookie === null) return;
  await cdp.send("Network.setCookie", { url: serverUrl, ...sessionCookie, httpOnly: true });
};

export class Driver {
  private constructor(
    private readonly engine: CdpBrowserEngine,
    private readonly profilesBefore: ReadonlySet<string>,
    private readonly session: BrowserSession,
  ) {}

  static available(): string | null {
    return findChromiumExecutable();
  }

  static launch(session: BrowserSession): Driver {
    if (findChromiumExecutable() === null) {
      throw new Error("No Chromium found. Install Chromium or set SCUTTLE_CHROMIUM_PATH.");
    }
    return new Driver(new CdpBrowserEngine(MOUSE_POINTER_ARGS), cdpProfiles(), session);
  }

  async newPage(width = 1440, height = 900, authGate: AuthGateSeed = "guest"): Promise<Page> {
    const handle = await this.engine.newPage({ width, height, colorScheme: "dark" });
    await setSessionCookie(handle.cdp, this.session);
    const page = await Page.attach(handle);
    await seedAuthGate(page, authGate);
    return page;
  }

  async close() {
    await this.engine.dispose();
    await Bun.sleep(1_000);
    await cleanupProfiles(this.profilesBefore);
  }
}
