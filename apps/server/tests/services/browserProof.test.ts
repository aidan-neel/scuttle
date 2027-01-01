import { expect, test, mock, afterEach } from "bun:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BrowserErrorDeltaTracker,
  captureBrowserProof,
} from "../../src/services/review/proof/browserProof.ts";

const url = "https://example.invalid/";
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Listener = (params: Record<string, unknown>) => void;
const setup = (events: Array<[string, Record<string, unknown>]>) => {
  const root = mkdtempSync(join(tmpdir(), "browser-proof-"));
  dirs.push(root);
  const listeners = new Map<string, Listener>();
  const close = mock(async () => {});
  const navigate = mock(async (_url: string) => {
    for (const [name, params] of events) listeners.get(name)?.(params);
  });
  const page = {
    navigate,
    close,
    screenshot: async () => png,
    cdp: {
      on: (name: string, listener: Listener) => {
        listeners.set(name, listener);
        return () => listeners.delete(name);
      },
    },
  };
  return {
    page,
    listeners,
    input: { engine: { newPage: async () => page }, url, screenshotDir: join(root, "screens") },
  };
};

test("captures clean proof and closes the page", async () => {
  const { page, listeners, input } = setup([
    ["Runtime.consoleAPICalled", { type: "log" }],
    ["Network.responseReceived", { response: { status: 200, url } }],
  ]);
  const proof = await captureBrowserProof(input);
  expect(page.navigate).toHaveBeenCalledWith(url);
  expect(readFileSync(proof.screenshotPath)).toEqual(png);
  expect(proof.consoleErrorCount).toBe(0);
  expect(proof.failedRequestCount).toBe(0);
  expect(page.close).toHaveBeenCalledTimes(1);
  expect(listeners.size).toBe(0);
});

test("records console, exception, HTTP and transport errors during navigation", async () => {
  const { input } = setup([
    ["Runtime.consoleAPICalled", { type: "error", args: [{ value: "oops" }] }],
    [
      "Runtime.exceptionThrown",
      { exceptionDetails: { exception: { description: "Error: boom" } } },
    ],
    ["Network.responseReceived", { response: { status: 503, url } }],
    ["Network.requestWillBeSent", { requestId: "1", request: { url } }],
    ["Network.loadingFailed", { requestId: "1", errorText: "disconnected" }],
  ]);
  const proof = await captureBrowserProof(input);
  expect(proof.consoleErrors).toEqual(["oops", "Error: boom"]);
  expect(proof.failedRequests).toEqual(["503 " + url, "disconnected " + url]);
  expect(proof.consoleErrorCount).toBe(2);
  expect(proof.failedRequestCount).toBe(2);
});

test("navigation failure still releases the page", async () => {
  const { page, input, listeners } = setup([]);
  page.navigate.mockRejectedValueOnce(new Error("offline"));
  await expect(captureBrowserProof(input)).rejects.toThrow("offline");
  expect(page.close).toHaveBeenCalledTimes(1);
  expect(listeners.size).toBe(0);
});

test("one cursor tracks interleaved diagnostics without consuming them", () => {
  const tracker = new BrowserErrorDeltaTracker();
  tracker.recordConsoleError("old");
  const { cursor } = tracker.snapshotSince(0);
  tracker.recordFailedRequest("404");
  tracker.recordConsoleError("new");
  expect(tracker.snapshotSince(cursor)).toEqual({
    cursor: 3,
    failedRequests: ["404"],
    consoleErrors: ["new"],
  });
  expect(tracker.snapshotSince(3)).toEqual({ cursor: 3, failedRequests: [], consoleErrors: [] });
  expect(tracker.snapshotSince(0).consoleErrors).toEqual(["old", "new"]);
});
