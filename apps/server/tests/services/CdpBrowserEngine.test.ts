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

  test("appends the caller's extra flags after the defaults", () => {
    const args = buildChromiumLaunchArgs("/usr/bin/chromium", "/tmp/scuttle-cdp-test", ["--x"]);

    expect(args.at(-1)).toBe("--x");
  });
});
