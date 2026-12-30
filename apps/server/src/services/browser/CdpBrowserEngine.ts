import type { PreviewColorScheme, PreviewHistoryAction } from "@scuttle/contracts";
import { CdpClient } from "./cdpClient.ts";
import { navigateAndSettle, traverseHistory } from "./cdpNavigation.ts";
import { launchChromium, type RunningBrowser, stopBrowser } from "./chromiumLaunch.ts";

export interface CdpPageHandle {
  readonly targetId: string;
  readonly cdp: CdpClient;
  readonly resize: (
    width: number,
    height: number,
    mobile: boolean,
    scale?: number,
  ) => Promise<void>;
  readonly setAppearance: (scheme: PreviewColorScheme) => Promise<void>;
  readonly navigate: (url: string, timeoutMs?: number) => Promise<void>;
  readonly history: (action: PreviewHistoryAction, timeoutMs?: number) => Promise<boolean>;
  readonly setContent: (html: string) => Promise<void>;
  readonly evaluate: <T = unknown>(expression: string) => Promise<T>;
  readonly screenshot: (opts?: {
    readonly clip?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly scale?: number;
    };
    readonly captureBeyondViewport?: boolean;
    /** Set to get a JPEG of this quality, not a PNG. */
    readonly jpegQuality?: number;
  }) => Promise<Uint8Array>;
  readonly close: () => Promise<void>;
}

interface RenderedPngResult {
  readonly bytes: Uint8Array;
  readonly base64: string;
  readonly width: number;
  readonly height: number;
}

interface ComputedNodeStyleResult {
  readonly nodeId: string;
  readonly tag: string;
  readonly rect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly styles: Record<string, string>;
}

const MAX_FIT_HEIGHT = 8000;
const NAVIGATION_TIMEOUT_MS = 15_000;

const fitPageToContent = async (
  page: CdpPageHandle,
  size: { readonly width: number; readonly height: number },
  scale: number,
): Promise<number> => {
  const measured = await page.evaluate<number>("document.body ? document.body.scrollHeight : 0");
  const height = measured > 0 ? Math.min(MAX_FIT_HEIGHT, Math.ceil(measured)) : size.height;
  await page.resize(size.width, height, false, scale);
  return height;
};

const pngSize = (bytes: Uint8Array): { readonly width: number; readonly height: number } => {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: header.getUint32(16), height: header.getUint32(20) };
};

const extractEvalValue = (res: Record<string, unknown>): unknown => {
  const details = res.exceptionDetails as Record<string, unknown> | undefined;
  if (details) {
    const ex = details.exception as Record<string, unknown> | undefined;
    const msg =
      (typeof ex?.description === "string" && ex.description) ||
      (typeof details.text === "string" && details.text) ||
      "Evaluation failed.";
    throw new Error(msg);
  }
  const result = res.result as Record<string, unknown> | undefined;
  return result?.value;
};

const COMPUTED_STYLE_KEYS = [
  "display",
  "position",
  "flexDirection",
  "justifyContent",
  "alignItems",
  "gap",
  "width",
  "height",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "backgroundColor",
  "color",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
  "borderRadius",
  "border",
  "boxShadow",
  "opacity",
];

export const CHROMIUM_IDLE_TIMEOUT_MS = 3 * 60_000;
const PAGE_CLOSE_TIMEOUT_MS = 2_000;

export class CdpBrowserEngine {
  private running: RunningBrowser | null = null;
  private starting: Promise<RunningBrowser> | null = null;
  private launching: RunningBrowser["proc"] | null = null;
  private disposed = false;
  private openPages = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly idleTimeoutMs: number;
  private readonly killOnExit = () => {
    try {
      this.running?.proc.kill("SIGKILL");
    } catch {}
  };

  constructor(
    private readonly extraArgs: ReadonlyArray<string> = [],
    options?: { readonly idleTimeoutMs?: number },
  ) {
    this.idleTimeoutMs = options?.idleTimeoutMs ?? CHROMIUM_IDLE_TIMEOUT_MS;
  }

  get browserPid(): number | null {
    return this.running?.proc.pid ?? null;
  }

  private ensureBrowser(): Promise<RunningBrowser> {
    if (this.disposed) return Promise.reject(new Error("The browser engine has shut down."));
    if (this.running) return Promise.resolve(this.running);

    this.starting ??= this.startBrowser().finally(() => {
      this.starting = null;
    });

    return this.starting;
  }

  private pageOpened(): void {
    this.openPages += 1;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private pageClosed(browser: RunningBrowser): void {
    if (browser !== this.running) return;
    this.openPages = Math.max(0, this.openPages - 1);
    if (this.disposed || this.openPages > 0 || this.idleTimer !== null) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.openPages === 0) void this.closeBrowser();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  async recycle(pid: number): Promise<void> {
    if (this.browserPid === pid) await this.closeBrowser();
  }

  private async closeBrowser(): Promise<void> {
    const running = this.running;
    this.running = null;
    if (!running) return;
    process.off("exit", this.killOnExit);
    await stopBrowser(running);
  }

  private async startBrowser(): Promise<RunningBrowser> {
    const browser = await launchChromium(this.extraArgs, (proc) => {
      this.launching = proc;
    }).finally(() => {
      this.launching = null;
    });
    if (this.disposed) {
      await stopBrowser(browser);
      throw new Error("The browser engine shut down while Chromium was starting.");
    }

    void browser.proc.exited.then(() => {
      if (this.running?.proc !== browser.proc) return;
      this.running = null;
      process.off("exit", this.killOnExit);
    });
    this.openPages = 0;
    this.running = browser;
    process.once("exit", this.killOnExit);

    return browser;
  }

  async newPage(options?: {
    readonly width?: number;
    readonly height?: number;
    readonly mobile?: boolean;
    readonly scale?: number;
    readonly colorScheme?: PreviewColorScheme;
  }): Promise<CdpPageHandle> {
    const browser = await this.ensureBrowser();
    this.pageOpened();
    try {
      return await this.openPage(browser, options);
    } catch (error) {
      this.pageClosed(browser);
      throw error;
    }
  }

  private async openPage(
    browser: RunningBrowser,
    options?: {
      readonly width?: number;
      readonly height?: number;
      readonly mobile?: boolean;
      readonly scale?: number;
      readonly colorScheme?: PreviewColorScheme;
    },
  ): Promise<CdpPageHandle> {
    const res = await fetch(`${browser.httpBase}/json/new?about:blank`, { method: "PUT" });
    if (!res.ok) {
      throw new Error(`Failed to open CDP tab (${res.status}).`);
    }
    const target = (await res.json()) as { id: string; webSocketDebuggerUrl: string };
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Runtime.enable"),
      cdp.send("Network.enable"),
      cdp.send("DOM.enable"),
    ]);

    const resize = async (width: number, height: number, mobile: boolean, scale = 1) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: Math.max(100, Math.round(width)),
        height: Math.max(100, Math.round(height)),
        deviceScaleFactor: scale,
        mobile,
      });
    };

    const setAppearance = async (scheme: PreviewColorScheme) => {
      const features = scheme === "system" ? [] : [{ name: "prefers-color-scheme", value: scheme }];
      await cdp.send("Emulation.setEmulatedMedia", { features });
    };

    await resize(
      options?.width ?? 1440,
      options?.height ?? 900,
      options?.mobile ?? false,
      options?.scale ?? 1,
    );
    if (options?.colorScheme && options.colorScheme !== "system") {
      await setAppearance(options.colorScheme);
    }

    const navigate = (url: string, timeoutMs = NAVIGATION_TIMEOUT_MS) =>
      navigateAndSettle(cdp, url, timeoutMs);
    const history = (action: PreviewHistoryAction, timeoutMs = NAVIGATION_TIMEOUT_MS) =>
      traverseHistory(cdp, action, timeoutMs);

    const setContent = async (html: string) => {
      const tree = await cdp.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
      await cdp.send("Page.setDocumentContent", {
        frameId: tree.frameTree.frame.id,
        html,
      });
      await cdp.send("Runtime.evaluate", {
        expression:
          "Promise.resolve(document.fonts ? document.fonts.ready : undefined).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))",
        awaitPromise: true,
      });
    };

    const evaluate = async <T = unknown>(expression: string): Promise<T> => {
      const result = await cdp.send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      return extractEvalValue(result) as T;
    };

    const screenshot = async (opts?: {
      readonly clip?: {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
        readonly scale?: number;
      };
      readonly captureBeyondViewport?: boolean;
      readonly jpegQuality?: number;
    }): Promise<Uint8Array> => {
      const result = await cdp.send<{ data: string }>("Page.captureScreenshot", {
        ...(opts?.jpegQuality === undefined
          ? { format: "png" }
          : { format: "jpeg", quality: opts.jpegQuality }),
        ...(opts?.clip ? { clip: { scale: 1, ...opts.clip } } : {}),
        ...(opts?.captureBeyondViewport ? { captureBeyondViewport: true } : {}),
      });
      return new Uint8Array(Buffer.from(result.data, "base64"));
    };

    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      cdp.close();
      if (this.running !== browser) return;
      try {
        await fetch(`${browser.httpBase}/json/close/${target.id}`, {
          signal: AbortSignal.timeout(PAGE_CLOSE_TIMEOUT_MS),
        });
      } catch {
      } finally {
        this.pageClosed(browser);
      }
    };

    return {
      targetId: target.id,
      cdp,
      resize,
      setAppearance,
      navigate,
      history,
      setContent,
      evaluate,
      screenshot,
      close,
    };
  }

  async renderHtmlToPng(
    html: string,
    opts: {
      readonly width: number;
      readonly height: number;
      readonly fitContent?: boolean;
      readonly scale?: number;
      readonly selector?: string;
    },
  ): Promise<RenderedPngResult> {
    const scale = opts.scale ?? 1;
    const page = await this.newPage({
      width: opts.width,
      height: opts.height,
      mobile: false,
      scale,
    });
    try {
      await page.setContent(html);
      let clip: { x: number; y: number; width: number; height: number } | undefined;
      if (opts.fitContent) {
        const height = await fitPageToContent(page, opts, scale);
        clip = { x: 0, y: 0, width: opts.width, height };
      }
      if (opts.selector) {
        const rect = await page.evaluate<{
          x: number;
          y: number;
          width: number;
          height: number;
        } | null>(
          `(() => { const el = document.querySelector(${JSON.stringify(opts.selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.max(0, r.x), y: Math.max(0, r.y), width: Math.max(1, r.width), height: Math.max(1, r.height) }; })()`,
        );
        if (!rect) throw new Error(`No element matches ${opts.selector}.`);
        clip = rect;
      }
      const bytes = await page.screenshot(
        clip ? { clip, captureBeyondViewport: true } : { captureBeyondViewport: true },
      );
      return {
        bytes,
        base64: Buffer.from(bytes).toString("base64"),
        ...pngSize(bytes),
      };
    } finally {
      await page.close();
    }
  }

  async extractComputedStyles(
    html: string,
    opts: {
      readonly width: number;
      readonly height: number;
      readonly fitContent?: boolean;
      readonly nodeIds: ReadonlyArray<string>;
    },
  ): Promise<ReadonlyArray<ComputedNodeStyleResult>> {
    const page = await this.newPage({ width: opts.width, height: opts.height, mobile: false });
    try {
      await page.setContent(html);
      if (opts.fitContent) await fitPageToContent(page, opts, 1);
      const expr = `(() => {
        const ids = ${JSON.stringify(opts.nodeIds)};
        const keys = ${JSON.stringify(COMPUTED_STYLE_KEYS)};
        return ids.map((nodeId) => {
          const el = document.querySelector('[data-scuttle-node="' + CSS.escape(nodeId) + '"]');
          if (!el) return null;
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          const styles = {};
          for (const k of keys) styles[k] = cs[k];
          return {
            nodeId,
            tag: el.tagName.toLowerCase(),
            rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
            styles,
          };
        }).filter(Boolean);
      })()`;
      const result = await page.evaluate<ComputedNodeStyleResult[]>(expr);
      return Array.isArray(result) ? result : [];
    } finally {
      await page.close();
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.launching?.kill("SIGKILL");
    await this.starting?.catch(() => {});
    await this.closeBrowser();
  }
}
