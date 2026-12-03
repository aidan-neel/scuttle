import { describe, expect, test } from "bun:test";
import { buildChromiumLaunchArgs } from "../../src/services/browser/CdpBrowserEngine.ts";

describe("buildChromiumLaunchArgs", () => {
  test("launches headless Chromium with audio muted in the given profile", () => {
    const args = buildChromiumLaunchArgs("/usr/bin/chromium", "/tmp/scuttle-cdp-test");

    expect(args[0]).toBe("/usr/bin/chromium");
    expect(args).toContain("--headless=new");
    expect(args).toContain("--mute-audio");
    expect(args).toContain("--user-data-dir=/tmp/scuttle-cdp-test");
  });
});
