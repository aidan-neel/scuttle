/// <reference types="bun" />
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { DesktopBridge } from "@scuttle/contracts";
import { resolveDesktopServerUrl } from "../../src/lib/desktopBridge.ts";

const setBridge = (bridge: DesktopBridge | undefined) => {
  const host = globalThis as unknown as { window?: { scuttleDesktop?: DesktopBridge } };
  host.window ??= {};
  if (bridge === undefined) delete host.window.scuttleDesktop;
  else host.window.scuttleDesktop = bridge;
};

afterEach(() => {
  setBridge(undefined);
});

describe("resolveDesktopServerUrl", () => {
  test("returns the synchronous bridge.info.serverUrl without calling getDesktopInfo IPC", async () => {
    const getDesktopInfo = mock(async () => ({
      platform: "win32" as const,
      appVersion: "0.6.4",
      serverUrl: "http://127.0.0.1:4312",
    }));
    setBridge({
      info: { platform: "win32", appVersion: "0.6.4", serverUrl: "http://127.0.0.1:4312" },
      getDesktopInfo,
    } as unknown as DesktopBridge);

    expect(await resolveDesktopServerUrl()).toBe("http://127.0.0.1:4312");
    expect(getDesktopInfo).not.toHaveBeenCalled();
  });

  test("falls back to getDesktopInfo when bridge.info.serverUrl is empty or missing", async () => {
    const getDesktopInfo = mock(async () => ({
      platform: "darwin" as const,
      appVersion: "0.6.4",
      serverUrl: "http://127.0.0.1:4399",
    }));
    setBridge({
      info: { platform: "darwin", appVersion: "0.6.4", serverUrl: "" },
      getDesktopInfo,
    } as unknown as DesktopBridge);

    expect(await resolveDesktopServerUrl()).toBe("http://127.0.0.1:4399");
    expect(getDesktopInfo).toHaveBeenCalledTimes(1);
  });
});
