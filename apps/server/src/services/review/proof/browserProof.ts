import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CdpPageHandle } from "../../browser/CdpBrowserEngine.ts";
import { isRecord } from "../../rowDecoders.ts";

type ProofPage = Pick<CdpPageHandle, "navigate" | "screenshot" | "close"> & {
  readonly cdp: Pick<CdpPageHandle["cdp"], "on">;
};

export interface BrowserProofResult {
  readonly url: string;
  readonly screenshotPath: string;
  readonly consoleErrorCount: number;
  readonly failedRequestCount: number;
  readonly consoleErrors: readonly string[];
  readonly failedRequests: readonly string[];
  readonly capturedAt: string;
}

export class BrowserErrorDeltaTracker {
  private readonly events: Array<{ kind: "console" | "request"; message: string }> = [];
  private offset = 0;
  constructor(private readonly limit = Infinity) {}
  private trim() {
    if (this.events.length > this.limit) {
      this.events.shift();
      this.offset++;
    }
  }
  recordConsoleError(message: string) {
    this.events.push({ kind: "console", message });
    this.trim();
  }
  recordFailedRequest(message: string) {
    this.events.push({ kind: "request", message });
    this.trim();
  }
  snapshotSince(cursor = 0) {
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];
    for (const event of this.events.slice(Math.max(0, cursor - this.offset))) {
      if (event.kind === "console") consoleErrors.push(event.message);
      else failedRequests.push(event.message);
    }
    return { cursor: this.offset + this.events.length, consoleErrors, failedRequests };
  }
}

const consoleArgument = (arg: unknown) => {
  if (!isRecord(arg)) return String(arg);
  return String(arg.description ?? arg.value ?? arg.unserializableValue ?? arg.type ?? "");
};

export const observeBrowserErrors = (page: ProofPage, tracker: BrowserErrorDeltaTracker) => {
  const requests = new Map<string, string>();
  const { cdp } = page;
  return [
    cdp.on("Runtime.consoleAPICalled", ({ type, args }) => {
      if (type !== "error" && type !== "assert") return;
      const message = Array.isArray(args) ? args.map(consoleArgument).join(" ") : "";
      tracker.recordConsoleError(message || "console." + type);
    }),
    cdp.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
      if (!isRecord(exceptionDetails)) return;
      const { exception, text } = exceptionDetails;
      tracker.recordConsoleError(
        (isRecord(exception) && consoleArgument(exception)) || String(text ?? "Uncaught exception"),
      );
    }),
    cdp.on("Network.requestWillBeSent", ({ requestId, request }) => {
      if (typeof requestId === "string" && isRecord(request) && typeof request.url === "string")
        requests.set(requestId, request.url);
    }),
    cdp.on("Network.responseReceived", ({ response, requestId }) => {
      if (!isRecord(response) || typeof response.status !== "number" || response.status < 400)
        return;
      tracker.recordFailedRequest(String(response.status) + " " + String(response.url ?? ""));
      if (typeof requestId === "string") requests.delete(requestId);
    }),
    cdp.on("Network.loadingFinished", ({ requestId }) => {
      if (typeof requestId === "string") requests.delete(requestId);
    }),
    cdp.on("Network.loadingFailed", ({ requestId, errorText }) => {
      if (typeof requestId !== "string") return;
      tracker.recordFailedRequest(
        String(errorText ?? "Request failed") + " " + (requests.get(requestId) ?? requestId),
      );
      requests.delete(requestId);
    }),
  ];
};

export const captureBrowserProof = async ({
  engine,
  url,
  screenshotDir,
  waitMs = 0,
}: {
  readonly engine: { newPage: () => Promise<ProofPage> };
  readonly url: string;
  readonly screenshotDir: string;
  readonly waitMs?: number;
}): Promise<BrowserProofResult> => {
  const page = await engine.newPage();
  const tracker = new BrowserErrorDeltaTracker();
  const unsubscribe: Array<() => void> = [];
  try {
    unsubscribe.push(...observeBrowserErrors(page, tracker));
    await page.navigate(url);
    if (waitMs > 0) await Bun.sleep(waitMs);
    const bytes = await page.screenshot();
    const capturedAt = new Date().toISOString();
    const { consoleErrors, failedRequests } = tracker.snapshotSince();
    const screenshotPath = join(screenshotDir, randomUUID() + ".png");
    await mkdir(screenshotDir, { recursive: true });
    await writeFile(screenshotPath, bytes, { flag: "wx" });
    return {
      url,
      screenshotPath,
      consoleErrors,
      failedRequests,
      consoleErrorCount: consoleErrors.length,
      failedRequestCount: failedRequests.length,
      capturedAt,
    };
  } finally {
    for (const off of unsubscribe) off();
    await page.close();
  }
};
