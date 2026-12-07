import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { PreviewColorScheme } from "@scuttle/contracts";
import { CdpClient } from "./cdpClient.ts";
import { findChromiumExecutable } from "./findChromium.ts";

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

// A first launch on a cold machine, such as a fresh CI runner, can take longer than 15s.
export const CHROMIUM_LAUNCH_TIMEOUT_MS = 45_000;

interface RunningBrowser {
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly httpBase: string;
  readonly userDataDir: string;
}

const waitForDevToolsPort = async (
  stderr: ReadableStream<Uint8Array>,
  timeoutMs = CHROMIUM_LAUNCH_TIMEOUT_MS,
): Promise<string> => {
  const reader = stderr.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const remaining = Math.max(50, deadline - Date.now());
    const result = await Promise.race([
      reader.read(),
      new Promise<{ readonly done: true; readonly value: undefined }>((resolve) =>
        setTimeout(() => resolve({ done: true, value: undefined }), remaining),
      ),
    ]);
    if (result.value) {
      buf += decoder.decode(result.value, { stream: true });
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(buf);
      if (match?.[1]) {
        void (async () => {
          try {
            while (!(await reader.read()).done) {
              // Drain remaining stderr so Chromium never blocks on a full pipe.
            }
          } catch {}
        })();
        return `http://127.0.0.1:${match[1]}`;
      }
    }
    if (result.done) break;
  }
  throw new Error(`Chromium did not expose a DevTools endpoint within ${timeoutMs}ms.`);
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

export const buildChromiumLaunchArgs = (
  executable: string,
  userDataDir: string,
  extraArgs: ReadonlyArray<string> = [],
): string[] => [
  executable,
  "--headless=new",
  "--mute-audio",
  "--no-sandbox",
  "--disable-gpu",
  "--disable-dev-shm-usage",
  "--disable-background-networking",
  "--no-first-run",
  "--no-default-browser-check",
  "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=0",
  `--user-data-dir=${userDataDir}`,
  ...extraArgs,
];

export class CdpBrowserEngine {
  private running: RunningBrowser | null = null;
  private starting: Promise<RunningBrowser> | null = null;

  constructor(private readonly extraArgs: ReadonlyArray<string> = []) {}

  private async ensureBrowser(): Promise<RunningBrowser> {
    if (this.running) return this.running;
    if (this.starting) return this.starting;
    this.starting = this.launchBrowser();
    try {
      this.running = await this.starting;
      return this.running;
    } finally {
      this.starting = null;
    }
  }

  private async launchBrowser(): Promise<RunningBrowser> {
    const executable = findChromiumExecutable();
    if (!executable) {
      throw new Error(
        "No Chromium/Chrome executable found. Install Chromium or set SCUTTLE_CHROMIUM_PATH.",
      );
    }
    const userDataDir = NodePath.join("/tmp", `scuttle-cdp-${crypto.randomUUID().slice(0, 8)}`);
    NodeFS.mkdirSync(userDataDir, { recursive: true });

    const proc = Bun.spawn(buildChromiumLaunchArgs(executable, userDataDir, this.extraArgs), {
      // Keep TMPDIR short so Chromium's Unix domain socket never hits SUN_LEN limits.
      env: { ...process.env, TMPDIR: "/tmp" },
      stdout: "ignore",
      stderr: "pipe",
      windowsHide: true,
    });

    try {
      const httpBase = await waitForDevToolsPort(proc.stderr);
      void proc.exited.then(() => {
        if (this.running?.proc === proc) this.running = null;
      });
      return { proc, httpBase, userDataDir };
    } catch (error) {
      try {
        proc.kill("SIGKILL");
      } catch {}
      try {
        NodeFS.rmSync(userDataDir, { recursive: true, force: true });
      } catch {}
      throw error;
    }
  }

  async newPage(options?: {
    readonly width?: number;
    readonly height?: number;
    readonly mobile?: boolean;
    readonly scale?: number;
    readonly colorScheme?: PreviewColorScheme;
  }): Promise<CdpPageHandle> {
    const browser = await this.ensureBrowser();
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

    const navigate = async (url: string, timeoutMs = 15_000) => {
      const loaded = new Promise<void>((resolve) => {
        const off = cdp.on("Page.loadEventFired", () => {
          off();
          resolve();
        });
        setTimeout(() => {
          off();
          resolve();
        }, timeoutMs);
      });
      await cdp.send("Page.navigate", { url });
      await loaded;
    };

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
    }): Promise<Uint8Array> => {
      const result = await cdp.send<{ data: string }>("Page.captureScreenshot", {
        format: "png",
        ...(opts?.clip ? { clip: { scale: 1, ...opts.clip } } : {}),
        ...(opts?.captureBeyondViewport ? { captureBeyondViewport: true } : {}),
      });
      return new Uint8Array(Buffer.from(result.data, "base64"));
    };

    const close = async () => {
      cdp.close();
      try {
        await fetch(`${browser.httpBase}/json/close/${target.id}`);
      } catch {}
    };

    return {
      targetId: target.id,
      cdp,
      resize,
      setAppearance,
      navigate,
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
    const running = this.running;
    this.running = null;
    if (!running) return;
    try {
      running.proc.kill("SIGTERM");
    } catch {}
    try {
      NodeFS.rmSync(running.userDataDir, { recursive: true, force: true });
    } catch {}
  }
}
